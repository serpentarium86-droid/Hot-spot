import * as THREE from 'three';
import type { MapDef } from '../engine/types';
import { PX } from '../engine/types';

/**
 * Туман войны в мировых координатах.
 * Каждый кадр на маленьком канвасе (вид карты сверху) рисуется конус обзора игрока,
 * а все материалы мира читают эту маску по своей мировой позиции XZ:
 * вне обзора картинка темнее и обесцвечена. В отличие от экранной маски,
 * это работает с перспективной камерой и стенами любой высоты.
 */
export const FOV_ANGLE = Math.PI / 2;   // угол обзора 90°
export const VIEW_DIST = 750;           // дальность обзора, пиксели карты
export const NEAR = 70;                 // вокруг себя видно всегда

const RES = 4; // пикселей карты на пиксель маски

export const fowUniforms = {
  uFow: { value: null as THREE.Texture | null },
  uFowRect: { value: new THREE.Vector4(0, 0, 1, 1) }, // minX, minZ, 1/sizeX, 1/sizeZ (метры)
  uFowOn: { value: 0 },
};

const patched = new WeakSet<THREE.Material>();

/** Подмешивает маску обзора в стандартный материал. Совместимо с другими патчами (цепочка onBeforeCompile). */
export function patchFow(mat: THREE.Material): void {
  if (patched.has(mat) || !(mat instanceof THREE.MeshStandardMaterial)) return;
  patched.add(mat);
  const prev = mat.onBeforeCompile.bind(mat);
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer);
    Object.assign(shader.uniforms, fowUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFowXZ;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 fowWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fowWp = instanceMatrix * fowWp;
        #endif
        fowWp = modelMatrix * fowWp;
        vFowXZ = fowWp.xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFowXZ; uniform sampler2D uFow; uniform vec4 uFowRect; uniform float uFowOn;')
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        if (uFowOn > 0.5) {
          vec2 fuv = (vFowXZ - uFowRect.xy) * uFowRect.zw;
          float vis = texture2D(uFow, fuv).r;
          float l = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 hidden = mix(vec3(l) * vec3(0.85, 0.9, 1.1), gl_FragColor.rgb, 0.45) * 0.58;
          gl_FragColor.rgb = mix(hidden, gl_FragColor.rgb, vis);
        }`);
  };
  mat.customProgramCacheKey = () => prevKey() + '|fow';
  mat.needsUpdate = true;
}

/** Проходит по объекту и патчит все стандартные материалы. */
export function patchFowTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) patchFow(x);
  });
}

/** Луч против прямоугольников стен (slab test). Возвращает дистанцию до стены. */
export function castRay(map: MapDef, ox: number, oy: number, ang: number, max: number): number {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let best = max;
  for (const w of map.walls) {
    const t1 = (w.x - ox) / dx, t2 = (w.x + w.w - ox) / dx;
    const t3 = (w.y - oy) / dy, t4 = (w.y + w.h - oy) / dy;
    const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4));
    const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
    if (tmax >= 0 && tmin <= tmax && tmin < best) best = Math.max(tmin, 0);
  }
  return best;
}

/** Видит ли наблюдатель (x,y,угол) точку — так же, как это делал 2D-клиент. */
export function canSee(map: MapDef, vx: number, vy: number, va: number, x: number, y: number): boolean {
  const dx = x - vx, dy = y - vy, d = Math.hypot(dx, dy);
  if (d < NEAR) return true;
  let da = Math.atan2(dy, dx) - va;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  if (Math.abs(da) > FOV_ANGLE / 2 || d > VIEW_DIST) return false;
  return castRay(map, vx, vy, Math.atan2(dy, dx), d) >= d - 2;
}

/** Маска обзора: канвас размером с карту (1 пиксель = RES пикселей карты). */
export class FogOfWar {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  private map: MapDef | null = null;
  /** готовый многоугольник обзора — его же рисует миникарта */
  poly: [number, number][] = [];

  constructor() {
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    fowUniforms.uFow.value = this.texture;
  }

  setMap(map: MapDef): void {
    this.map = map;
    // запас по краям: за пределами карты тоже «не видно»
    const pad = 400;
    this.canvas.width = Math.ceil((map.w + pad * 2) / RES);
    this.canvas.height = Math.ceil((map.h + pad * 2) / RES);
    this.texture.dispose();
    this.texture.image = this.canvas;
    fowUniforms.uFowRect.value.set(-pad * PX, -pad * PX, 1 / ((map.w + pad * 2) * PX), 1 / ((map.h + pad * 2) * PX));
    this.ctx.fillStyle = '#fff'; this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.texture.needsUpdate = true;
  }

  /** Выключить (в меню и для наблюдателя) — видно всё. */
  disable(): void { fowUniforms.uFowOn.value = 0; }

  /** Перерисовать конус обзора. Координаты — пиксели карты. */
  update(x: number, y: number, a: number): void {
    if (!this.map) return;
    fowUniforms.uFowOn.value = 1;
    const N = 90, pts: [number, number][] = [];
    pts.push([x, y]);
    for (let i = 0; i <= N; i++) {
      const ang = a - FOV_ANGLE / 2 + (FOV_ANGLE * i) / N;
      // +14: чтобы ближняя грань стены, в которую упёрся взгляд, тоже освещалась
      const d = Math.min(VIEW_DIST, castRay(this.map, x, y, ang, VIEW_DIST) + 14);
      pts.push([x + Math.cos(ang) * d, y + Math.sin(ang) * d]);
    }
    this.poly = pts;
    const g = this.ctx, pad = 400;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.filter = 'none';
    g.fillStyle = '#000'; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(1 / RES, 0, 0, 1 / RES, pad / RES, pad / RES);
    g.filter = 'blur(2px)';
    const grad = g.createRadialGradient(x, y, 0, x, y, VIEW_DIST);
    grad.addColorStop(0, '#fff'); grad.addColorStop(0.7, '#fff'); grad.addColorStop(1, '#000');
    g.fillStyle = grad;
    g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts) g.lineTo(p[0], p[1]);
    g.closePath(); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(x, y, NEAR, 0, Math.PI * 2); g.fill();
    this.texture.needsUpdate = true;
  }
}
