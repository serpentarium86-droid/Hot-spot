import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Пересчитывает UV проекцией по доминирующей оси нормали — в метрах мира.
 * Так текстуры на стенах любых размеров имеют одинаковую плотность (как triplanar, но запечённый).
 */
export function boxProjectUV(g: THREE.BufferGeometry, matrix?: THREE.Matrix4): THREE.BufferGeometry {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nrm, i);
    if (matrix) { p.applyMatrix4(matrix); n.applyMatrix3(nm!).normalize(); }
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    if (ay >= ax && ay >= az) { uv[i * 2] = p.x; uv[i * 2 + 1] = p.z; }
    else if (ax >= az) { uv[i * 2] = p.z; uv[i * 2 + 1] = p.y; }
    else { uv[i * 2] = p.x; uv[i * 2 + 1] = p.y; }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Скруглённый (bevel) бокс, поставленный на землю в точке (x, z), UV в метрах. */
export function bevelBox(w: number, h: number, d: number, x: number, y: number, z: number, radius = 0.05, rotY = 0): THREE.BufferGeometry {
  const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, w / 2.1, h / 2.1, d / 2.1));
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y + h / 2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return boxProjectUV(g);
}

/** Цилиндр, стоящий на земле (или повёрнутый), UV в метрах. */
export function cylinder(rTop: number, rBot: number, h: number, seg: number, m: THREE.Matrix4): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  g.applyMatrix4(m);
  return boxProjectUV(g);
}

export const M = {
  at: (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1): THREE.Matrix4 =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s)),
};

/**
 * Копилка геометрии: складываем куски по материалам и по «чанкам» карты,
 * в конце сливаем в минимум мешей (меньше draw calls + работает frustum culling).
 */
export class GeometryBatcher {
  private buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  constructor(private chunkSize: number) {}

  add(mat: THREE.Material, g: THREE.BufferGeometry): void {
    g.computeBoundingBox();
    const c = g.boundingBox!.getCenter(new THREE.Vector3());
    const key = mat.uuid + ':' + Math.floor(c.x / this.chunkSize) + ':' + Math.floor(c.z / this.chunkSize);
    let b = this.buckets.get(key);
    if (!b) { b = { mat, geos: [] }; this.buckets.set(key, b); }
    // приводим атрибуты к общему набору (position, normal, uv)
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) boxProjectUV(g);
    b.geos.push(g.index ? g.toNonIndexed() : g);
  }

  build(opts: { castShadow: boolean; receiveShadow: boolean }): THREE.Group {
    const group = new THREE.Group();
    for (const { mat, geos } of this.buckets.values()) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = opts.castShadow; mesh.receiveShadow = opts.receiveShadow;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}
