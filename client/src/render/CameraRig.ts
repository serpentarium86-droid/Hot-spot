import * as THREE from 'three';

/**
 * Камера сверху под углом (как в Hades): следует за игроком с упреждением в сторону прицела.
 * Тряска по модели «trauma» (сила = trauma², плавный шум), отдельный удар-«толчок» при выстреле.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private focus = new THREE.Vector3();
  private trauma = 0;
  private kick = new THREE.Vector3();
  private t = 0;
  height = 15;
  back = 8;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(40, aspect, 0.5, 900);
  }

  /** Сильнее тряска = ближе к 1. Складывается, но ограничена. */
  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  /** Короткий толчок камеры против направления выстрела. */
  recoil(dir: THREE.Vector3, k: number): void { this.kick.addScaledVector(dir, -k); }

  setAspect(a: number): void {
    this.camera.aspect = a;
    // в портретной ориентации камера выше, чтобы видеть больше по ширине
    this.height = a < 1 ? 22 : 15; this.back = a < 1 ? 10 : 8;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, target: THREE.Vector3, lookAhead: THREE.Vector3, snap = false): void {
    this.t += dt;
    const want = target.clone().addScaledVector(lookAhead, 2.2);
    if (snap) this.focus.copy(want); else this.focus.lerp(want, 1 - Math.pow(0.004, dt));
    this.kick.multiplyScalar(Math.pow(0.0001, dt));
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    const n = (k: number): number => Math.sin(this.t * 37 + k) * 0.6 + Math.sin(this.t * 61 + k * 2) * 0.4;
    const off = new THREE.Vector3(n(1) * s * 0.6, n(2) * s * 0.3, n(3) * s * 0.6).add(this.kick);
    this.camera.position.set(this.focus.x, this.height, this.focus.z + this.back).add(off);
    this.camera.lookAt(this.focus.x + off.x * 0.5, 0, this.focus.z + off.z * 0.5);
    this.camera.rotateZ(n(4) * s * 0.03);
  }

  get focusPoint(): THREE.Vector3 { return this.focus; }
}
