import * as THREE from 'three';

export type CameraMode = 'top' | 'chase' | 'fps';

/**
 * Камера боя. Два режима:
 *  - «Сверху» (top): вид сверху под углом, следует за игроком с упреждением в сторону взгляда;
 *  - «За спиной» (chase): камера сзади-сверху, поворачивается вместе с бойцом, вперёд видно дальше;
 *  - «От первого лица» (fps): камера в голове бойца, смотрит туда же, куда он.
 * zoom — множитель расстояния (настройка «Отдаление камеры»).
 * Тряска по модели «trauma» (сила = trauma², плавный шум), отдельный удар-«толчок» при выстреле.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private focus = new THREE.Vector3();
  private trauma = 0;
  private kick = new THREE.Vector3();
  private t = 0;
  private portrait = false;
  /** сглаженный поворот камеры в режиме «за спиной», радианы (как facing у персонажа) */
  private yaw = 0;
  mode: CameraMode = 'top';
  private lastTarget: THREE.Vector3 | null = null;
  private bobT = 0;
  private bobAmp = 0;
  /** сила покачивания (0..1) — по ней качается оружие от первого лица */
  bob = 0;
  get bobPhase(): number { return this.bobT; }
  zoom = 1;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(40, aspect, 0.5, 900);
    this.setAspect(aspect);
  }

  /** Сильнее тряска = ближе к 1. Складывается, но ограничена. */
  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  /** Короткий толчок камеры против направления выстрела. */
  recoil(dir: THREE.Vector3, k: number): void { this.kick.addScaledVector(dir, -k); }

  setAspect(a: number): void {
    this.camera.aspect = a;
    this.portrait = a < 1;
    this.camera.updateProjectionMatrix();
  }

  /** Сразу поставить поворот камеры (при входе в бой и после возрождения). */
  snapYaw(facing: number): void { this.yaw = facing; }

  /**
   * @param target   позиция игрока
   * @param lookAhead куда сместить взгляд (единичный вектор или ноль)
   * @param facing   поворот бойца — нужен режиму «за спиной»
   */
  update(dt: number, target: THREE.Vector3, lookAhead: THREE.Vector3, snap = false, facing: number | null = null): void {
    this.t += dt;
    const chase = this.mode === 'chase' && facing !== null;
    const fps = this.mode === 'fps' && facing !== null;
    // за спиной угол обзора шире, чтобы видеть больше по сторонам; от первого лица — ещё шире
    const fov = fps ? (this.portrait ? 80 : 72) : chase ? 55 : 40;
    const near = fps ? 0.05 : 0.5;
    if (this.camera.fov !== fov || this.camera.near !== near) { this.camera.fov = fov; this.camera.near = near; this.camera.updateProjectionMatrix(); }
    if (fps) {
      this.yaw = facing!;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      // покачивание головы при беге (bob) — по скорости смещения
      const moved = this.lastTarget ? Math.hypot(target.x - this.lastTarget.x, target.z - this.lastTarget.z) / Math.max(dt, 1e-3) : 0;
      this.lastTarget = target.clone();
      this.bobAmp += (Math.min(moved / 8, 1) - this.bobAmp) * Math.min(1, dt * 8);
      this.bobT += dt * (6 + moved * 0.9);
      this.bob = this.bobAmp;
      const bobY = Math.sin(this.bobT * 2) * 0.05 * this.bobAmp, bobX = Math.cos(this.bobT) * 0.04 * this.bobAmp;
      this.applyShake(dt);
      const off = this.shakeOffset().multiplyScalar(0.35);
      const eye = new THREE.Vector3(target.x + fx * 0.2 - fz * bobX, 1.95 + bobY, target.z + fz * 0.2 + fx * bobX).add(off);
      this.camera.position.copy(eye);
      // взгляд чуть вниз, чтобы видеть пол рядом и укрытия
      this.camera.lookAt(eye.x + fx * 10, eye.y - 1.1, eye.z + fz * 10);
      this.focus.set(target.x + fx * 6, 0, target.z + fz * 6);
      this.camera.rotateZ(this.noise(4) * this.trauma * this.trauma * 0.02);
      return;
    }
    const z = this.zoom;
    let height: number, back: number;
    const want = target.clone();
    if (chase) {
      // камера жёстко привязана к спине бойца: тот же поворот и та же точка, без запаздывания
      this.yaw = facing!;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      // смотрим далеко вперёд, камера ниже — горизонт видно дальше
      want.x += fx * 8 * z; want.z += fz * 8 * z;
      height = (this.portrait ? 8 : 6) * z;
      back = (this.portrait ? 6 : 4.2) * z;
      this.focus.copy(want);
      this.applyShake(dt);
      const off = this.shakeOffset();
      this.camera.position.set(this.focus.x - fx * (back + 8 * z), height, this.focus.z - fz * (back + 8 * z)).add(off);
      this.camera.lookAt(this.focus.x + off.x * 0.5, 0, this.focus.z + off.z * 0.5);
    } else {
      want.addScaledVector(lookAhead, 2.6 * z);
      height = (this.portrait ? 27 : 19) * z;
      back = (this.portrait ? 12 : 10) * z;
      if (snap) this.focus.copy(want); else this.focus.lerp(want, 1 - Math.pow(0.004, dt));
      this.applyShake(dt);
      const off = this.shakeOffset();
      this.camera.position.set(this.focus.x, height, this.focus.z + back).add(off);
      this.camera.lookAt(this.focus.x + off.x * 0.5, 0, this.focus.z + off.z * 0.5);
    }
    this.camera.rotateZ(this.noise(4) * this.trauma * this.trauma * 0.03);
  }

  /**
   * «Зомби-оборона»: камера сзади-сверху за героем у баррикады, смотрит вверх по улице.
   * По горизонтали держится ближе к середине улицы, чтобы было видно оба тротуара.
   */
  defense(dt: number, hero: THREE.Vector3, streetW: number): void {
    this.t += dt;
    const fov = this.portrait ? 62 : 48;
    if (this.camera.fov !== fov || this.camera.near !== 0.5) { this.camera.fov = fov; this.camera.near = 0.5; this.camera.updateProjectionMatrix(); }
    const z = Math.min(this.zoom, 1.1);
    const cx = streetW / 2 + (hero.x - streetW / 2) * 0.35;
    const want = new THREE.Vector3(cx, 0, hero.z - 9 * z);
    this.focus.lerp(want, 1 - Math.pow(0.02, dt));
    this.applyShake(dt);
    const off = this.shakeOffset();
    this.camera.position.set(this.focus.x, (this.portrait ? 15 : 13) * z, this.focus.z + (this.portrait ? 17.5 : 15) * z).add(off);
    this.camera.lookAt(this.focus.x + off.x * 0.5, 0, this.focus.z - 2 + off.z * 0.5);
    this.camera.rotateZ(this.noise(4) * this.trauma * this.trauma * 0.03);
  }

  private applyShake(dt: number): void {
    this.kick.multiplyScalar(Math.pow(0.0001, dt));
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
  }
  private noise(k: number): number { return Math.sin(this.t * 37 + k) * 0.6 + Math.sin(this.t * 61 + k * 2) * 0.4; }
  private shakeOffset(): THREE.Vector3 {
    const s = this.trauma * this.trauma;
    return new THREE.Vector3(this.noise(1) * s * 0.6, this.noise(2) * s * 0.3, this.noise(3) * s * 0.6).add(this.kick);
  }

  get focusPoint(): THREE.Vector3 { return this.focus; }
}
