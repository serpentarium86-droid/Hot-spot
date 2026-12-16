import * as THREE from 'three';

/**
 * CPU-частицы, отрисовка одним draw call на режим смешивания (THREE.Points + свой шейдер).
 * Две системы: аддитивная (искры, огонь, вспышки) и обычная (дым, пыль, брызги).
 */
interface Spawn {
  pos: THREE.Vector3; vel: THREE.Vector3; life: number; size: [number, number];
  color: THREE.ColorRepresentation; alpha?: number; gravity?: number; drag?: number; soft?: number;
}

class ParticleSystem {
  readonly points: THREE.Points;
  private max: number;
  private n = 0;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array;
  private life: Float32Array; private maxLife: Float32Array; private s0: Float32Array; private s1: Float32Array;
  private a0: Float32Array; private grav: Float32Array; private drag: Float32Array; private soft: Float32Array;
  private aSize: Float32Array; private aAlpha: Float32Array;
  private geo: THREE.BufferGeometry;

  constructor(max: number, additive: boolean) {
    this.max = max;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max); this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.a0 = new Float32Array(max); this.grav = new Float32Array(max); this.drag = new Float32Array(max); this.soft = new Float32Array(max);
    this.aSize = new Float32Array(max); this.aAlpha = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.aSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.aAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSoft', new THREE.BufferAttribute(this.soft, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aSoft;
        uniform float uScale; varying vec3 vColor; varying float vAlpha; varying float vSoft;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / -mv.z;
          vColor = aColor; vAlpha = aAlpha; vSoft = aSoft;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor; varying float vAlpha; varying float vSoft;
        void main() {
          vec2 c = gl_PointCoord - 0.5; float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float a = mix(1.0 - step(0.85, d), pow(1.0 - d, 1.5), vSoft);
          gl_FragColor = vec4(vColor, a * vAlpha);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  setScale(px: number): void { (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = px; }

  spawn(p: Spawn): void {
    if (this.n >= this.max) return;
    const i = this.n++, c = new THREE.Color(p.color);
    this.pos.set([p.pos.x, p.pos.y, p.pos.z], i * 3); this.vel.set([p.vel.x, p.vel.y, p.vel.z], i * 3); this.col.set([c.r, c.g, c.b], i * 3);
    this.life[i] = this.maxLife[i] = p.life; this.s0[i] = p.size[0]; this.s1[i] = p.size[1];
    this.a0[i] = p.alpha ?? 1; this.grav[i] = p.gravity ?? 0; this.drag[i] = p.drag ?? 0; this.soft[i] = p.soft ?? 1;
  }

  update(dt: number): void {
    for (let i = 0; i < this.n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); i--; continue; }
      const k = 1 - this.life[i] / this.maxLife[i];
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt; this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02 && this.grav[i] > 0) { this.pos[i * 3 + 1] = 0.02; this.vel[i * 3 + 1] *= -0.3; this.vel[i * 3] *= 0.6; this.vel[i * 3 + 2] *= 0.6; }
      this.aSize[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * k;
      this.aAlpha[i] = this.a0[i] * (k < 0.1 ? k / 0.1 : 1 - (k - 0.1) / 0.9);
    }
    this.geo.setDrawRange(0, this.n);
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha', 'aSoft']) (this.geo.attributes[name] as THREE.BufferAttribute).needsUpdate = true;
  }

  private kill(i: number): void {
    const j = --this.n;
    if (i === j) return;
    const c3 = (a: Float32Array): void => { a[i * 3] = a[j * 3]; a[i * 3 + 1] = a[j * 3 + 1]; a[i * 3 + 2] = a[j * 3 + 2]; };
    c3(this.pos); c3(this.vel); c3(this.col);
    for (const a of [this.life, this.maxLife, this.s0, this.s1, this.a0, this.grav, this.drag, this.soft]) a[i] = a[j];
  }

  clear(): void { this.n = 0; }
}

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const rr = (a: number): number => (Math.random() * 2 - 1) * a;

export class Particles {
  readonly add: ParticleSystem;
  readonly alpha: ParticleSystem;
  readonly group = new THREE.Group();
  private fireAcc = 0;
  private waterAcc = 0;
  private moteAcc = 0;

  constructor(max: number) {
    this.add = new ParticleSystem(Math.round(max * 0.6), true);
    this.alpha = new ParticleSystem(Math.round(max * 0.4), false);
    this.group.add(this.alpha.points, this.add.points);
  }

  setViewport(heightPx: number, fovDeg: number): void {
    const s = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    this.add.setScale(s); this.alpha.setScale(s);
  }

  /** Вспышка у ствола + дымок + гильза. */
  muzzle(p: THREE.Vector3, dir: THREE.Vector3, heavy: boolean): void {
    for (let i = 0; i < (heavy ? 7 : 4); i++) {
      const s = Math.random();
      this.add.spawn({ pos: p.clone().addScaledVector(dir, s * 0.25), vel: dir.clone().multiplyScalar(2 + s * 4).add(v(rr(1), rr(0.5), rr(1))), life: 0.06, size: [heavy ? 0.7 : 0.45, 0.1], color: '#ffd27a' });
    }
    this.alpha.spawn({ pos: p.clone(), vel: dir.clone().multiplyScalar(0.8).add(v(0, 0.6, 0)), life: 0.7, size: [0.15, heavy ? 0.9 : 0.5], color: '#c9c2b5', alpha: 0.35, drag: 2 });
    const side = v(-dir.z, 0, dir.x);
    this.add.spawn({ pos: p.clone().addScaledVector(dir, -0.4), vel: side.multiplyScalar(-2 - Math.random()).add(v(0, 2.5, 0)), life: 0.9, size: [0.06, 0.06], color: '#d9a441', gravity: 12, soft: 0 });
  }

  /** Искры от попадания пули в стену. */
  sparks(p: THREE.Vector3, n = 8, color = '#ffb347'): void {
    for (let i = 0; i < n; i++) this.add.spawn({ pos: p.clone(), vel: v(rr(4), Math.random() * 4, rr(4)), life: 0.25 + Math.random() * 0.25, size: [0.12, 0.02], color, gravity: 14, soft: 0.3 });
    this.alpha.spawn({ pos: p.clone(), vel: v(0, 0.8, 0), life: 0.6, size: [0.2, 0.8], color: '#b9a88c', alpha: 0.4, drag: 3 });
  }

  /** Попадание по бойцу: облачко пыли с ткани и красноватые брызги (без жести). */
  hit(p: THREE.Vector3): void {
    for (let i = 0; i < 10; i++) this.alpha.spawn({ pos: p.clone(), vel: v(rr(3), Math.random() * 3, rr(3)), life: 0.35, size: [0.14, 0.05], color: '#a3242a', alpha: 0.9, gravity: 9, soft: 0.2 });
    this.alpha.spawn({ pos: p.clone(), vel: v(0, 0.5, 0), life: 0.5, size: [0.3, 0.9], color: '#d8cbb3', alpha: 0.35, drag: 3 });
  }

  /** Пыль из-под ног. */
  dust(p: THREE.Vector3, color = '#c8a878'): void {
    this.alpha.spawn({ pos: p.clone().add(v(rr(0.15), 0.05, rr(0.15))), vel: v(rr(0.6), 0.5 + Math.random() * 0.5, rr(0.6)), life: 0.7, size: [0.2, 0.7], color, alpha: 0.35, drag: 2.5 });
  }

  /** Сбор монетки: золотые искры по спирали вверх. */
  coin(p: THREE.Vector3): void {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      this.add.spawn({ pos: p.clone(), vel: v(Math.cos(a) * 2, 2 + Math.random() * 2, Math.sin(a) * 2), life: 0.6, size: [0.18, 0.02], color: '#ffd84a', drag: 2 });
    }
  }

  /** Смерть: угольки от растворения. */
  embers(p: THREE.Vector3): void {
    for (let i = 0; i < 40; i++) this.add.spawn({ pos: p.clone().add(v(rr(0.4), Math.random() * 1.6, rr(0.4))), vel: v(rr(0.6), 0.8 + Math.random() * 1.5, rr(0.6)), life: 0.8 + Math.random() * 0.8, size: [0.1, 0.02], color: Math.random() < 0.5 ? '#ff7a2a' : '#ffd27a', drag: 1 });
    for (let i = 0; i < 6; i++) this.alpha.spawn({ pos: p.clone().add(v(rr(0.3), 0.3 + Math.random(), rr(0.3))), vel: v(rr(0.3), 0.6, rr(0.3)), life: 1.4, size: [0.4, 1.4], color: '#3a3330', alpha: 0.4, drag: 1.5 });
  }

  /** Подбор оружия: кольцо зелёных искр. */
  pickup(p: THREE.Vector3): void {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      this.add.spawn({ pos: p.clone().add(v(0, 0.3, 0)), vel: v(Math.cos(a) * 3, 1, Math.sin(a) * 3), life: 0.5, size: [0.2, 0.02], color: '#8dff6a', drag: 3 });
    }
  }

  /** Непрерывные эффекты: огонь в бочках, брызги фонтанов, пылинки в воздухе. */
  ambient(dt: number, fires: THREE.Vector3[], fountains: THREE.Vector3[], focus: THREE.Vector3, motes: boolean): void {
    this.fireAcc += dt * 30;
    while (this.fireAcc > 1) {
      this.fireAcc -= 1;
      for (const f of fires) {
        this.add.spawn({ pos: f.clone().add(v(rr(0.2), 0, rr(0.2))), vel: v(rr(0.3), 1.6 + Math.random(), rr(0.3)), life: 0.5 + Math.random() * 0.3, size: [0.5, 0.1], color: Math.random() < 0.5 ? '#ff6a1a' : '#ffb347', drag: 1 });
        if (Math.random() < 0.3) this.alpha.spawn({ pos: f.clone().add(v(0, 0.8, 0)), vel: v(rr(0.3), 1.2, rr(0.3)), life: 2, size: [0.4, 1.8], color: '#2b2522', alpha: 0.35, drag: 0.5 });
      }
    }
    this.waterAcc += dt * 40;
    while (this.waterAcc > 1) {
      this.waterAcc -= 1;
      for (const w of fountains) this.alpha.spawn({ pos: w.clone(), vel: v(rr(0.8), 2.2 + Math.random() * 0.6, rr(0.8)), life: 0.7, size: [0.08, 0.05], color: '#d8f3ff', alpha: 0.8, gravity: 9.8, soft: 0.5 });
    }
    if (motes) {
      this.moteAcc += dt * 6;
      while (this.moteAcc > 1) {
        this.moteAcc -= 1;
        this.add.spawn({ pos: focus.clone().add(v(rr(14), 0.5 + Math.random() * 3, rr(10))), vel: v(0.3 + rr(0.2), rr(0.1), rr(0.2)), life: 4, size: [0.05, 0.05], color: '#fff1c4', alpha: 0.5 });
      }
    }
  }

  update(dt: number): void { this.add.update(dt); this.alpha.update(dt); }
  clear(): void { this.add.clear(); this.alpha.clear(); }
}
