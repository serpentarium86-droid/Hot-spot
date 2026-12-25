import * as THREE from 'three';
import { createSoldier, type SoldierRig } from '../assets/Soldier';
import { createWeapon } from '../assets/Weapons';
import { paint } from '../assets/Materials';
import { createOutlineMaterial, patchCharacter, type CharacterUniforms } from '../shaders/patches';
import type { GearId, NetPlayer, WeaponId } from '../engine/types';
import { PX } from '../engine/types';

const wrap = (a: number): number => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

/**
 * Боец в 3D: скелетная анимация с наложением слоёв (ноги + верх тела + аддитивная отдача),
 * поворот ног в сторону бега отдельно от прицела, эффекты попадания/смерти/щита, табличка с именем.
 */
export class Character {
  readonly root = new THREE.Group();
  /**
   * Имя и полоска здоровья живут в отдельной «оверлейной» сцене: она рисуется поверх постобработки,
   * поэтому текст чёткий (без bloom/зерна) и не попадает в проходы AO.
   */
  readonly overlay = new THREE.Group();
  private rig: SoldierRig;
  private mixer: THREE.AnimationMixer;
  private act: Record<string, THREE.AnimationAction> = {};
  private u: CharacterUniforms = { uFlash: { value: 0 }, uDissolve: { value: 0 }, uShield: { value: 0 } };
  private weaponId: WeaponId | null = null;
  private weapon: THREE.Group | null = null;
  private helmet: THREE.Mesh;
  private medkit: THREE.Mesh;
  private tag: THREE.Sprite;
  private hpBar: THREE.Sprite;
  private hpCanvas = document.createElement('canvas');
  private lastHp = -1;
  private outline: THREE.SkinnedMesh | null = null;

  /** сглаженная позиция и поворот, метры/радианы */
  pos = new THREE.Vector3();
  facing = 0;
  private target = new THREE.Vector3();
  private targetFacing = 0;
  /** поворот корпуса с оружием относительно тела (автоприцел крутит только торс), радианы */
  aimYaw = 0;
  private targetAimYaw = 0;
  /** наклоны тела при беге: вбок (в повороты/стрейф) и вперёд (разгон) */
  private leanSide = 0;
  private leanFwd = 0;
  private prevVel = new THREE.Vector3();
  /** на бегу без стрельбы оружие опущено к груди («спринт»), при выстреле — снова у плеча */
  private lowReady = 0;
  private vel = new THREE.Vector3();
  speed = 0;
  alive = true;
  private deadT = 0;
  private stepAcc = 0;
  /** вызывается на каждом шаге — пыль/следы/звук */
  onStep: ((p: THREE.Vector3) => void) | null = null;
  visibleToMe = true;
  /** исходные повороты таза и корпуса: поворот ног добавляется к ним заново каждый кадр */
  private restHips = new THREE.Quaternion();
  private restSpine = new THREE.Quaternion();
  private restNeck = new THREE.Quaternion();
  /** недавно стрелял: корпус не качается, чтобы ствол смотрел на цель */
  private fireT = 0;
  /** «живой» корпус: опережение при повороте и лёгкое покачивание влево-вправо */
  private torsoLead = 0;
  private t = Math.random() * 10;
  /** зомби: серо-зелёная кожа, сутулая походка, руки вперёд, без жилета и таблички с именем */
  zombie = false;
  private zScale = 1;
  private maxHpSeen = 0;

  constructor(readonly id: string, name: string, readonly color: string, outline: boolean, isMe: boolean) {
    this.rig = createSoldier(color);
    for (const m of Object.values(this.rig.materials)) patchCharacter(m, this.u);
    // стилизованные пропорции: боец чуть крупнее «реального», чтобы читаться с высоты камеры
    this.rig.mesh.scale.setScalar(1.2);
    this.root.add(this.rig.mesh);
    if (outline) {
      this.outline = new THREE.SkinnedMesh(this.rig.mesh.geometry, createOutlineMaterial(0.022, isMe ? 0xffffff : 0x15110d, this.u));
      this.outline.bind(this.rig.mesh.skeleton, this.rig.mesh.bindMatrix);
      this.outline.frustumCulled = false;
      this.rig.mesh.add(this.outline);
    }
    this.restHips.copy(this.rig.bones.hips.quaternion);
    this.restSpine.copy(this.rig.bones.spine.quaternion);
    this.restNeck.copy(this.rig.bones.neck.quaternion);
    this.mixer = new THREE.AnimationMixer(this.rig.mesh);
    for (const [k, clip] of Object.entries(this.rig.clips)) {
      const a = this.mixer.clipAction(clip);
      if (k === 'fire') { a.blendMode = THREE.AdditiveAnimationBlendMode; a.setLoop(THREE.LoopOnce, 1); }
      if (k === 'death') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      // прыжок-«приземление» НЕ замирает на последнем кадре: иначе он навсегда перекрывал бы шаги
      if (k === 'jump') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = false; }
      this.act[k] = a;
    }
    for (const k of ['idle', 'walk', 'run', 'aim']) { this.act[k].play(); this.act[k].setEffectiveWeight(k === 'idle' || k === 'aim' ? 1 : 0); }

    // каска и аптечка — отдельные меши на костях
    this.helmet = new THREE.Mesh(new THREE.SphereGeometry(0.165, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), paint('#4b5320', 0.6));
    this.helmet.position.set(0, 0.12, -0.005); this.helmet.castShadow = true;
    this.rig.bones.head.add(this.helmet);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.02), new THREE.MeshStandardMaterial({ color: '#d33', emissive: '#a00', emissiveIntensity: 0.6 }));
    cross.position.set(0, 0.04, -0.27);
    this.medkit = cross; this.rig.bones.chest.add(cross);

    this.tag = makeTag(name, isMe);
    this.tag.position.y = 2.75;
    this.overlay.add(this.tag);
    this.hpCanvas.width = 64; this.hpCanvas.height = 8;
    const hpTex = new THREE.CanvasTexture(this.hpCanvas);
    this.hpBar = new THREE.Sprite(new THREE.SpriteMaterial({ map: hpTex, depthTest: false, transparent: true, toneMapped: false }));
    this.hpBar.scale.set(1.0, 0.13, 1); this.hpBar.position.y = 2.5; this.hpBar.renderOrder = 10;
    this.overlay.add(this.hpBar);
  }

  /** Новые данные с сервера. */
  sync(p: NetPlayer): void {
    if (p.zk && !this.zombie) this.makeZombie(p.zk, p.s ?? 1);
    this.target.set(p.x * PX, 0, p.y * PX);
    // тело смотрит туда, куда направил игрок (v), корпус с оружием — к цели (a)
    const body = p.v ?? p.a;
    this.targetFacing = Math.PI / 2 - body;
    this.targetAimYaw = THREE.MathUtils.clamp(wrap(body - p.a), -1.2, 1.2);
    if (p.alive && !this.alive) this.respawn();
    if (!p.alive && this.alive) this.die();
    if (p.alive && this.pos.distanceTo(this.target) > 6) this.pos.copy(this.target); // телепорт
    this.setWeapon(p.w);
    if (!this.zombie) {
      this.helmet.visible = p.g.includes('helmet');
      this.medkit.visible = p.g.includes('medkit');
      this.rig.materials.dark.color.set(p.g.includes('boots') ? '#5a4632' : '#2a2622');
    }
    if (p.hit) this.u.uFlash.value = 1;
    this.u.uShield.value = p.sh ? 1 : 0;
    this.maxHpSeen = Math.max(this.maxHpSeen, p.mhp);
    if (p.hp !== this.lastHp) { this.lastHp = p.hp; drawHp(this.hpCanvas, p.hp / p.mhp); (this.hpBar.material.map as THREE.Texture).needsUpdate = true; }
  }

  private makeZombie(kind: string, scale: number): void {
    this.zombie = true; this.zScale = scale;
    const m = this.rig.materials;
    m.skin.color.set(kind === 'boss' ? '#8f9b6e' : kind === 'brute' ? '#7d8a6a' : '#9aa77e');
    m.skin.roughness = 0.9;
    // ночью зомби должны читаться: лёгкое мертвенное свечение кожи
    m.skin.emissive.set('#4f7a2a'); m.skin.emissiveIntensity = 1.1;
    m.uniform.emissive.set('#2a3320'); m.uniform.emissiveIntensity = 0.9;
    m.pants.emissive.set('#1a1d22'); m.pants.emissiveIntensity = 0.8;
    m.vest.color.set(kind === 'runner' ? '#3b3a36' : '#4a3f35');
    m.gear.color.set('#3a332b');
    m.dark.color.set('#231d18');
    this.helmet.visible = false; this.medkit.visible = false;
    this.rig.mesh.scale.setScalar(1.2 * scale);
    // у каждого зомби своя одежда: оттенок по id
    let h = 0; for (const ch of this.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const shirts = ['#8aa0b4', '#b4846a', '#7a9a6a', '#9a6a84', '#b4a88a', '#6a80a8', '#a8905a', '#c0c0b8'];
    if (kind === 'walker' || kind === 'runner') m.uniform.color.set(shirts[h % shirts.length]);
    m.pants.color.set(['#2f3540', '#3a3328', '#2a2f2a', '#40382f'][(h >> 3) % 4]);
    // светящиеся глаза — ночью видно издалека
    const eyeMat = new THREE.MeshStandardMaterial({ color: '#331100', emissive: kind === 'boss' ? '#ff3010' : '#ffd23a', emissiveIntensity: 9, toneMapped: false });
    for (const sx of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), eyeMat);
      e.position.set(sx * 0.06, 0.05, 0.125);
      this.rig.bones.head.add(e);
    }
    // пятна крови и рваные лоскуты на груди и спине
    const blood = new THREE.MeshStandardMaterial({ color: '#4a0a08', roughness: 0.35, metalness: 0.1 });
    const rag = new THREE.MeshStandardMaterial({ color: m.uniform.color.clone().multiplyScalar(0.6), roughness: 0.95, side: THREE.DoubleSide });
    const rnd = (k: number): number => ((h >> k) & 15) / 15;
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.CircleGeometry(0.06 + rnd(i * 3) * 0.06, 8), blood);
      const back = i === 2;
      b.position.set((rnd(i * 5) - 0.5) * 0.18, 0.05 + rnd(i * 2) * 0.15, back ? -0.15 : 0.155);
      if (back) b.rotation.y = Math.PI;
      this.rig.bones.chest.add(b);
    }
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.16), rag);
      r.position.set((i ? 1 : -1) * 0.12, -0.12, 0.13); r.rotation.set(0.3, 0, (i ? -1 : 1) * 0.4);
      this.rig.bones.spine.add(r);
    }
    if (kind === 'brute' || kind === 'boss') {
      // громила и мясник: фартук/жилет и наплечники
      const apron = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.03), new THREE.MeshStandardMaterial({ color: kind === 'boss' ? '#5a3a30' : '#3a3a3a', roughness: 0.8 }));
      apron.position.set(0, -0.1, 0.17); this.rig.bones.chest.add(apron);
      for (const sx of [-1, 1]) {
        const pad = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.6, metalness: 0.4 }));
        pad.position.set(sx * 0.2, 0.12, 0); this.rig.bones.chest.add(pad);
      }
    }
    this.tag.visible = false;
    this.hpBar.scale.set(0.9 * Math.min(1.6, scale), 0.11, 1);
    this.hpBar.position.y = 2.3 * scale;
    // бегуны шагают быстрее, громилы и мясник — медленно и тяжело
    const ts = kind === 'runner' ? 1.25 : kind === 'brute' || kind === 'boss' ? 0.7 : 0.85;
    this.act.walk.timeScale = ts; this.act.run.timeScale = ts;
  }

  private setWeapon(id: WeaponId): void {
    if (!id || id === this.weaponId) return;
    this.weaponId = id;
    if (this.weapon) this.weapon.removeFromParent();
    this.weapon = createWeapon(id);
    this.weapon.position.set(-0.13, 0.06, 0.32);
    this.rig.bones.chest.add(this.weapon);
  }

  /** Точка вылета пули в мировых координатах. */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const m = this.weapon?.getObjectByName('muzzle');
    return m ? m.getWorldPosition(out) : out.copy(this.pos).setY(1.3);
  }

  /** направление ствола (поворот тела + разворот корпуса к цели) */
  get aimFacing(): number { return this.facing + this.aimYaw; }
  fire(): void { this.fireT = 0.8; const a = this.act.fire; a.reset(); a.setEffectiveWeight(1); a.play(); }

  private die(): void {
    this.alive = false; this.deadT = 0;
    for (const k of ['walk', 'run', 'aim', 'idle']) this.act[k].fadeOut(0.15);
    this.act.death.reset().fadeIn(0.1).play();
  }

  private respawn(): void {
    this.alive = true; this.u.uDissolve.value = 0;
    this.act.death.stop();
    // БАГ: после смерти fadeOut выключал слои шагов (enabled = false), а play() их не включал обратно —
    // ноги и корпус «замирали». reset() снова включает слой.
    for (const k of ['idle', 'aim']) this.act[k].reset().fadeIn(0.2).play();
    for (const k of ['walk', 'run']) { this.act[k].reset().play(); this.act[k].setEffectiveWeight(0); }
    this.act.jump.reset().play();   // «приземление» после появления
    this.pos.copy(this.target); this.facing = this.targetFacing; this.aimYaw = this.targetAimYaw;
    this.root.visible = true;
  }

  update(dt: number, camera: THREE.Camera): void {
    // плавное следование за сервером
    const prev = this.pos.clone();
    if (this.alive) this.pos.lerp(this.target, 1 - Math.pow(0.0005, dt));
    this.vel.subVectors(this.pos, prev).divideScalar(Math.max(dt, 1e-4));
    this.speed += (this.vel.length() - this.speed) * Math.min(1, dt * 10);
    const turnLeft = wrap(this.targetFacing - this.facing);
    this.facing += turnLeft * Math.min(1, dt * 16);
    this.aimYaw += (this.targetAimYaw - this.aimYaw) * Math.min(1, dt * 14);
    // корпус чуть опережает поворот (как будто боец сначала разворачивает плечи)
    this.torsoLead += (THREE.MathUtils.clamp(turnLeft * 0.9, -0.45, 0.45) - this.torsoLead) * Math.min(1, dt * 10);
    this.t += dt;
    this.root.position.copy(this.pos);
    this.overlay.position.copy(this.pos);
    this.root.rotation.y = this.facing;

    if (this.alive) {
      // веса слоёв ног по скорости
      const s = this.speed;
      const wRun = THREE.MathUtils.clamp((s - 3.5) / 3, 0, 1), wWalk = THREE.MathUtils.clamp(s / 2, 0, 1) * (1 - wRun);
      this.act.idle.setEffectiveWeight(1 - wWalk - wRun);
      this.act.walk.setEffectiveWeight(wWalk); this.act.run.setEffectiveWeight(wRun);
      // бег спиной вперёд — анимация шагов идёт в обратную сторону
      const moveAng = Math.atan2(this.vel.x, this.vel.z);
      let rel = wrap(moveAng - this.facing);
      const back = Math.abs(rel) > Math.PI * 0.6;
      if (back) rel = wrap(rel - Math.PI);
      const ts = (back ? -1 : 1) * THREE.MathUtils.clamp(s / 3.2, 0.6, 1.6);
      this.act.walk.timeScale = ts; this.act.run.timeScale = ts * 0.9;
      this.stepAcc += s * dt;
      if (this.stepAcc > 0.8 && s > 1) { this.stepAcc = 0; this.onStep?.(this.pos); }
      // БАГ «юла»: поворот ног ниже добавлялся к повороту таза каждый кадр. Пока ни одна анимация
      // не перезаписывала таз (до первой смерти — прыжок после возрождения потом это маскировал),
      // поворот накапливался, и боец крутился. Теперь каждый кадр начинаем с исходной позы.
      this.rig.bones.hips.quaternion.copy(this.restHips);
      this.rig.bones.spine.quaternion.copy(this.restSpine);
      this.rig.bones.neck.quaternion.copy(this.restNeck);
      this.mixer.update(dt);
      // ноги поворачиваем в сторону бега, корпус — обратно к прицелу
      const legYaw = s > 0.5 ? THREE.MathUtils.clamp(rel, -1.1, 1.1) : 0;
      const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), legYaw);
      this.rig.bones.hips.quaternion.premultiply(qy);
      this.rig.bones.spine.quaternion.premultiply(qy.invert());
      // плечи поворачиваются влево-вправо: опережение поворота + спокойное покачивание, на бегу слабее
      this.fireT = Math.max(0, this.fireT - dt);
      const calm = (1 - THREE.MathUtils.clamp(s / 4, 0, 0.7)) * (this.fireT > 0 ? 0.15 : 1);
      const sway = (Math.sin(this.t * 1.15) * 0.12 + Math.sin(this.t * 0.47 + 1.3) * 0.07) * calm;
      // покачивание — небольшое, к нему голова доворачивает обратно
      const qs = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.torsoLead + sway);
      this.rig.bones.spine.quaternion.premultiply(qs);
      this.rig.bones.neck.quaternion.premultiply(qs.clone().invert().slerp(new THREE.Quaternion(), 0.5));
      // разворот корпуса к цели автоприцела: спина и грудь делят поворот, голова смотрит туда же
      const qa = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.aimYaw * 0.5);
      this.rig.bones.spine.quaternion.premultiply(qa);
      this.rig.bones.chest.quaternion.premultiply(qa);
      // Наклоны как в современных шутерах: в сторону поворота/стрейфа и вперёд при разгоне,
      // назад при резкой остановке. Считаем по ускорению в системе координат бойца.
      const acc = new THREE.Vector3().subVectors(this.vel, this.prevVel).divideScalar(Math.max(dt, 1e-3));
      this.prevVel.copy(this.vel);
      const fwdX = Math.sin(this.facing), fwdZ = Math.cos(this.facing);
      const sideSpeed = this.vel.x * fwdZ - this.vel.z * fwdX;           // + влево (персонаж смотрит в +Z, право = -X)
      const fwdAcc = acc.x * fwdX + acc.z * fwdZ;
      const wantSide = THREE.MathUtils.clamp(-sideSpeed * 0.045 - turnLeft * 0.25, -0.22, 0.22);
      const wantFwd = THREE.MathUtils.clamp(fwdAcc * 0.012 + Math.min(s, 6) * 0.012, -0.12, 0.2);
      this.leanSide += (wantSide - this.leanSide) * Math.min(1, dt * 6);
      this.leanFwd += (wantFwd - this.leanFwd) * Math.min(1, dt * 5);
      // корпус наклоняется целиком, таз — чуть-чуть (чтобы ноги не отрывались от земли)
      this.rig.bones.spine.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.leanFwd, 0, this.leanSide)));
      this.rig.bones.hips.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, this.leanSide * 0.3)));
      if (this.zombie) {
        // сутулость, голова набок, руки вытянуты вперёд и покачиваются
        const sw = Math.sin(this.t * 3.1) * 0.12;
        this.rig.bones.spine.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38, 0, sw * 0.5)));
        this.rig.bones.neck.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0, 0.35)));
        const armR = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.25 + sw, 0, 0));
        const armL = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.15 - sw, 0, 0));
        this.rig.bones['upperArm.R'].quaternion.multiply(armR);
        this.rig.bones['upperArm.L'].quaternion.multiply(armL);
      }
      // спринт: оружие опускается и уходит поперёк груди, руки ниже
      const ready = wRun * (this.fireT > 0 || Math.abs(this.aimYaw) > 0.15 ? 0 : 1);
      this.lowReady += (ready - this.lowReady) * Math.min(1, dt * 8);
      if (this.weapon) { this.weapon.rotation.x = this.lowReady * 0.6; this.weapon.rotation.y = this.lowReady * 0.55; }
      if (this.lowReady > 0.01) {
        const qd = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.lowReady * 0.55);
        this.rig.bones['upperArm.R'].quaternion.multiply(qd);
        this.rig.bones['upperArm.L'].quaternion.multiply(qd);
      }
    } else {
      this.deadT += dt;
      this.mixer.update(dt);
      if (this.deadT > 0.5) this.u.uDissolve.value = Math.min(1, (this.deadT - 0.5) / 1.1);
      if (this.deadT > 1.7) this.root.visible = false;
    }
    this.u.uFlash.value = Math.max(0, this.u.uFlash.value - dt * 8);
    this.tag.visible = this.alive && !this.zombie;
    this.hpBar.visible = this.alive && (!this.zombie || this.lastHp < this.maxHpSeen);
    // табличка всегда «лицом» к камере (Sprite), чуть прозрачнее вдали
    void camera;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.overlay.removeFromParent();
    this.mixer.stopAllAction();
    for (const m of Object.values(this.rig.materials)) m.dispose();
    (this.tag.material.map as THREE.Texture).dispose();
  }
}

function makeTag(name: string, isMe: boolean): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 256; c.height = 48;
  const g = c.getContext('2d')!;
  g.font = '600 28px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(name, 128, 24);
  g.fillStyle = isMe ? '#f2a33a' : '#ffffff'; g.fillText(name, 128, 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, toneMapped: false }));
  s.scale.set(2.4, 0.45, 1); s.renderOrder = 10;
  return s;
}

function drawHp(c: HTMLCanvasElement, k: number): void {
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 8);
  g.fillStyle = 'rgba(0,0,0,0.65)'; g.fillRect(0, 0, 64, 8);
  g.fillStyle = k > 0.5 ? '#5fd35f' : k > 0.25 ? '#e0c030' : '#e5483b';
  g.fillRect(1, 1, Math.max(0, 62 * k), 6);
}

export function gearList(g: GearId[]): string { return g.join(','); }
