import * as THREE from 'three';

/**
 * Декали на полу: следы пуль, следы ног, подпалины. Кольцевой буфер в InstancedMesh,
 * старые декали плавно исчезают (через масштаб).
 */
export class Decals {
  readonly group = new THREE.Group();
  private sets: Record<'hole' | 'step' | 'scorch', { mesh: THREE.InstancedMesh; next: number; born: Float32Array; life: number; size: Float32Array; pos: Float32Array; rot: Float32Array }>;
  private dummy = new THREE.Object3D();
  private time = 0;

  constructor() {
    const mk = (draw: (g: CanvasRenderingContext2D) => void, max: number, life: number) => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      draw(c.getContext('2d')!);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -6 });
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m, max);
      mesh.count = max; mesh.frustumCulled = false; mesh.receiveShadow = true;
      for (let i = 0; i < max; i++) { this.dummy.scale.setScalar(0); this.dummy.updateMatrix(); mesh.setMatrixAt(i, this.dummy.matrix); }
      this.group.add(mesh);
      return { mesh, next: 0, born: new Float32Array(max).fill(-1e9), life, size: new Float32Array(max), pos: new Float32Array(max * 2), rot: new Float32Array(max) };
    };
    this.sets = {
      hole: mk((g) => { const r = g.createRadialGradient(32, 32, 2, 32, 32, 30); r.addColorStop(0, 'rgba(10,8,6,0.95)'); r.addColorStop(0.3, 'rgba(30,25,20,0.6)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }, 160, 20),
      step: mk((g) => { g.fillStyle = 'rgba(70,45,25,0.45)'; g.beginPath(); g.ellipse(32, 22, 9, 14, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(32, 48, 7, 9, 0, 0, 7); g.fill(); }, 200, 8),
      scorch: mk((g) => { const r = g.createRadialGradient(32, 32, 4, 32, 32, 31); r.addColorStop(0, 'rgba(0,0,0,0.8)'); r.addColorStop(0.6, 'rgba(30,20,10,0.4)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }, 24, 30),
    };
  }

  add(kind: 'hole' | 'step' | 'scorch', x: number, z: number, size: number, rot = Math.random() * 6.28): void {
    const s = this.sets[kind], i = s.next;
    s.next = (i + 1) % s.born.length;
    s.born[i] = this.time; s.size[i] = size; s.pos[i * 2] = x; s.pos[i * 2 + 1] = z; s.rot[i] = rot;
  }

  update(dt: number): void {
    this.time += dt;
    for (const s of Object.values(this.sets)) {
      for (let i = 0; i < s.born.length; i++) {
        const age = this.time - s.born[i];
        const k = age > s.life ? 0 : age > s.life - 1 ? s.life - age : 1;
        this.dummy.position.set(s.pos[i * 2], 0.035, s.pos[i * 2 + 1]);
        this.dummy.rotation.set(0, s.rot[i], 0);
        this.dummy.scale.setScalar(Math.max(0, s.size[i] * k));
        this.dummy.updateMatrix();
        s.mesh.setMatrixAt(i, this.dummy.matrix);
      }
      s.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  clear(): void { for (const s of Object.values(this.sets)) s.born.fill(-1e9); }
}
