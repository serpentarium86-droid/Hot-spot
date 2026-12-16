import * as THREE from 'three';
import type { NetBullet } from '../engine/types';
import { PX } from '../engine/types';

/**
 * Трассеры пуль: вытянутые светящиеся квады (InstancedMesh, 1 draw call),
 * которые ориентированы по направлению полёта и «досчитываются» между пакетами сервера.
 */
export class Tracers {
  readonly mesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private max = 256;
  private last: NetBullet[] = [];
  private age = 0;

  constructor() {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(-0.5, 0, 0);
    const c = document.createElement('canvas'); c.width = 64; c.height = 8;
    const ctx = c.getContext('2d')!;
    const grd = ctx.createLinearGradient(0, 0, 64, 0);
    grd.addColorStop(0, 'rgba(255,160,60,0)'); grd.addColorStop(0.7, 'rgba(255,210,120,0.8)'); grd.addColorStop(1, 'rgba(255,255,230,1)');
    ctx.fillStyle = grd; ctx.fillRect(0, 2, 64, 4);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(3, 2.4, 1.6), side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(g, m, this.max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  set(bullets: NetBullet[]): void { this.last = bullets; this.age = 0; }

  update(dt: number): void {
    this.age += dt;
    const n = Math.min(this.last.length, this.max);
    for (let i = 0; i < n; i++) {
      const b = this.last[i];
      const dist = this.age * 1000 * PX;  // экстраполяция ~1000 px/с
      const x = b.x * PX + Math.cos(b.a) * dist, z = b.y * PX + Math.sin(b.a) * dist;
      this.dummy.position.set(x, 1.25, z);
      this.dummy.rotation.set(0, -b.a, 0);
      this.dummy.scale.set(1.4, 1, 0.09);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
