import * as THREE from 'three';
import Stats from 'stats.js';
import type { Loadout, MapDef, MatchInfo, NetEvent, NetPlayer, NetState, Profile } from './types';
import { PX } from './types';
import { isNative } from './ServerUrl';
import { Net } from './Net';
import { Input } from './Input';
import { FpsGovernor, loadQuality, lowerQuality, QUALITY, type QualityName, type QualityPreset } from './Quality';
import { Environment } from '../render/Environment';
import { PostFX } from '../render/PostFX';
import { buildWorld, type WorldInfo } from '../render/World';
import { Character } from '../render/Character';
import { CameraRig, type CameraMode } from '../render/CameraRig';
import { Particles } from '../fx/Particles';
import { Tracers } from '../fx/Tracers';
import { Decals } from '../fx/Decals';
import { FogOfWar, canSee, patchFowTree } from '../shaders/fow';
import { createEnergyMaterial, globalUniforms } from '../shaders/patches';
import { mats } from '../assets/Materials';
import { bevelBox } from '../assets/Geometry';
import { createWeapon } from '../assets/Weapons';
import { createViewModel } from '../assets/WeaponsHD';
import { audio } from '../audio/Audio';
import { UI } from '../ui/UI';
import { ZombieUI } from '../zombie/ZombieUI';
import { setNetMode } from './ServerUrl';

const tmpV = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
/** куда смотрит боец (тело и камера); автоприцел поворачивает только оружие */
const viewOf = (p: NetPlayer): number => p.v ?? p.a;

/** Ящик с оружием: деревянный ящик, энергетический луч и вращающееся над ним оружие. */
interface LootView { group: THREE.Group; weapon: THREE.Group; beam: THREE.Mesh; born: number }

/**
 * Главный класс игры: связывает сеть, ввод, 3D-мир, эффекты, звук и интерфейс.
 * Сервер полностью отвечает за правила; клиент только красиво показывает состояние
 * и сглаживает движение между тиками (20 раз в секунду).
 */
export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  /** Сцена для имён и полосок здоровья — рисуется после постобработки. */
  private overlayScene = new THREE.Scene();
  private env: Environment;
  private post!: PostFX;
  private rig: CameraRig;
  private world: WorldInfo | null = null;
  private fow = new FogOfWar();
  private particles!: Particles;
  private tracers = new Tracers();
  private decals = new Decals();
  private chars = new Map<string, Character>();
  private loot = new Map<string, LootView>();
  private coins: THREE.InstancedMesh;
  private muzzleLight = new THREE.PointLight('#ffb35a', 0, 9, 2);
  private input: Input;
  private net: Net;
  private ui: UI;
  private stats: Stats | null = null;
  private statsInfo: HTMLDivElement | null = null;
  private governor = new FpsGovernor();

  private quality: QualityPreset;
  private autoQuality: boolean;
  private mapId = '';
  private map: MapDef | null = null;
  private myId = '';
  private profile: Profile | null = null;
  private match: MatchInfo | null = null;
  private state: NetState | null = null;
  private lastInput = '';
  private lastMyShot = 0;
  private hitStop = 0;
  private damage = 0;
  private timer = new THREE.Timer();
  private menuOrbit = 0;
  private mouseNdc = new THREE.Vector2();
  private ray = new THREE.Raycaster();
  private aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.2);
  private lastFocus = new THREE.Vector3();
  private wasAlive = false;
  /** режим «за спиной»: куда смотрит боец (угол карты, как у сервера), меняется правым джойстиком */
  private chaseA = 0;
  /** последнее направление прицела мышью — когда курсор над самим бойцом, держим его */
  private lastMouseAim: { x: number; y: number } | null = null;
  private streak = 0;
  private lastKillAt = 0;
  private resultsShown = false;
  /** оружие в руках при виде от первого лица */
  private vm: THREE.Group | null = null;
  private vmId = '';
  private vmKick = 0;
  private vmSwap = 0;
  private vmReload = 0;
  /** «Бомба»: модель бомбы, разметка точек A/B, писк таймера */
  private bombView = new THREE.Group();
  private bombLed: THREE.MeshStandardMaterial;
  private bombLight = new THREE.PointLight('#ff2a1a', 0, 5, 2);
  private sitesView: THREE.Group | null = null;
  private sitesKey = '';
  private nextBeep = 0;
  private nextKey = 0;
  /** «Зомби-оборона» */
  private zui!: ZombieUI;
  private get zombie(): boolean { return this.match?.modeId === 'zombie'; }

  constructor(container: HTMLElement) {
    const { preset, auto } = loadQuality();
    this.quality = preset; this.autoQuality = auto;

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap // в r18x PCF уже мягкий (PCFSoft объединён с ним);
    container.appendChild(this.renderer.domElement);

    this.rig = new CameraRig(innerWidth / innerHeight);
    this.rig.mode = 'top';
    this.lookSens = Number(localStorage.getItem('lookSens')) || 0.0065;
    this.rig.zoom = Math.min(1.6, Math.max(0.8, Number(localStorage.getItem('camZoom')) || 1.15));
    this.env = new Environment(this.scene, this.renderer);
    this.scene.add(this.tracers.mesh, this.decals.group, this.muzzleLight);
    patchFowTree(this.decals.group);

    // монеты: один InstancedMesh на все — золотой PBR-материал с clearcoat
    const coinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.06, 20).rotateX(Math.PI / 2);
    this.coins = new THREE.InstancedMesh(coinGeo, mats().gold, 64);
    this.coins.castShadow = true; this.coins.count = 0;
    this.coins.frustumCulled = false;
    this.scene.add(this.coins);
    patchFowTree(this.coins);

    this.input = new Input(this.renderer.domElement);
    this.input.scheme = 'classic';   // v26: остался только вид сверху и обычное управление
    this.rig.mode = this.camModeFor();
    this.bombLed = this.buildBomb();
    this.renderer.domElement.addEventListener('pointermove', (e) => {
      this.mouseNdc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    });

    this.ui = new UI({
      play: () => { audio.unlock(); this.net.emit('play'); },
      genMap: (theme) => this.net.emit('genMap', theme),
      buy: (item) => this.net.emit('buy', item),
      rename: (n) => this.net.rename(n),
      bots: (n) => this.net.emit('bots', n),
      quality: (q) => this.setQuality(q),
      stats: (on) => this.toggleStats(on),
      leave: () => { if (this.zombie) this.net.emit('zleave'); this.ui.show('menu'); },
      map: (id) => this.net.emit('map', id),
      mode: (m) => this.switchMode(m),
      camera: (m) => { localStorage.setItem('cam', m); this.applyScheme(); },
      scheme: (sc) => { this.input.scheme = sc; localStorage.setItem('scheme', sc); this.applyScheme(); },
      sens: (v) => { this.lookSens = v; localStorage.setItem('lookSens', String(v)); },
      zoom: (z) => { this.rig.zoom = z; localStorage.setItem('camZoom', String(z)); },
    });
    this.zui = new ZombieUI({
      pick: (i) => this.net.emit('zpick', i),
      retry: () => { this.zui.reset(); this.net.emit('play'); },
      menu: () => { this.net.emit('zleave'); this.ui.show('menu'); },
    });
    document.addEventListener('pointerdown', () => audio.unlock(), { once: true });
    // игра свёрнута, экран погас или пришёл звонок — глушим звук и отпускаем джойстики
    const onHide = (): void => { audio.setHidden(true); this.input.reset(); };
    document.addEventListener('visibilitychange', () => (document.hidden ? onHide() : audio.setHidden(false)));
    addEventListener('pagehide', onHide);
    addEventListener('blur', () => { if (document.hidden) onHide(); });

    this.net = new Net({
      welcome: (d) => {
        this.myId = d.id; this.onProfile(d.profile); this.onLoadout(d.loadout); this.onMatch(d.match);
        // режим, выбранный до перезапуска (переход из «Зомби» в обычные режимы)
        const pm = localStorage.getItem('pendingMode');
        if (pm) { localStorage.removeItem('pendingMode'); this.net.emit('mode', pm); }
      },
      profile: (p) => this.onProfile(p),
      loadout: (l) => this.onLoadout(l),
      match: (m) => this.onMatch(m),
      state: (s) => this.onState(s),
      toast: (t) => this.ui.toast(t),
      status: (t) => this.ui.status(t),
    });

    this.applyQuality();
    this.toggleStats(localStorage.getItem('stats') === '1');
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  /** Загрузка завершена: подключаемся к серверу и запускаем цикл. */
  async start(): Promise<void> {
    this.ui.setLoading(0.92, 'Подключаюсь к серверу…');
    // пока сервер не ответил, показываем первую карту из ротации
    this.setMap(MAP_ORDER[0]);
    this.renderer.setAnimationLoop(() => this.frame());
    let ok = true;
    try { await this.net.connect(); } catch { ok = false; /* сообщение уже показано в статусе */ }
    this.ui.setLoading(1, 'Готово');
    this.ui.show('menu');
    // в приложении без сервера сразу открываем настройки с полем адреса
    if (!ok && isNative() && !this.net.offline) this.ui.openSettings(true);
  }

  // ===== Сетевые события =====

  private onProfile(p: Profile): void { this.profile = p; this.ui.setProfile(p); }
  private onLoadout(l: Loadout): void { this.ui.setLoadout(l); }

  /**
   * Смена режима в меню. «Зомби-оборона» работает только без сервера и со своим ядром,
   * поэтому переход в неё и обратно — через перезапуск страницы.
   */
  private switchMode(m: string): void {
    if (m === 'zombie') {
      if (this.zombie) return;
      localStorage.setItem('zmode', '1'); setNetMode('offline');
      location.reload(); return;
    }
    if (this.zombie) { localStorage.setItem('zmode', '0'); localStorage.setItem('pendingMode', m); location.reload(); return; }
    this.net.emit('mode', m);
  }

  private onMatch(m: MatchInfo): void {
    if (m.zmap && !MAPS[m.map]) MAPS[m.map] = m.zmap;
    this.zui.setActive(m.modeId === 'zombie');
    // случайные карты строим у себя по их id (тот же генератор, что на сервере)
    for (const id of [m.map, m.nextMap]) if (id?.startsWith('gen:') && !MAPS[id]) { const g = generateMap(id); if (g) MAPS[id] = g; }
    const prev = this.match;
    this.match = m;
    this.ui.setMatch(m);
    if (m.map !== this.mapId) this.setMap(m.map);
    if (m.phase === 'results' && m.results && !this.resultsShown) {
      this.resultsShown = true;
      this.ui.results(m, this.profile?.name ?? '');
      this.ui.show('menu');
    }
    if (m.phase === 'play') {
      if (prev?.phase === 'results') { audio.matchStart(); this.decals.clear(); }
      this.resultsShown = false;
    }
  }

  private onState(s: NetState): void {
    this.state = s;
    const seen = new Set<string>();
    for (const p of s.players) {
      seen.add(p.id);
      let c = this.chars.get(p.id);
      // сменилась команда (цвет формы) — пересоздаём бойца
      if (c && c.color !== p.color) { c.dispose(); this.chars.delete(p.id); c = undefined; }
      if (!c) {
        c = new Character(p.id, p.name, p.color, this.quality.outline, p.id === this.myId);
        c.sync(p); c.pos.set(p.x * PX, 0, p.y * PX);
        const isMe = p.id === this.myId;
        c.onStep = (pos) => this.footstep(pos, isMe, c!);
        this.chars.set(p.id, c);
        this.scene.add(c.root);
        this.overlayScene.add(c.overlay);
      }
      const wasAlive = c.alive;
      c.sync(p);
      // возрождение: столб искр в точке появления (если её видно)
      if (!wasAlive && p.alive && (p.id === this.myId || this.visible(p.x, p.y))) this.particles.pickup(new THREE.Vector3(p.x * PX, 0.2, p.y * PX));
    }
    for (const [id, c] of this.chars) if (!seen.has(id)) { c.dispose(); this.chars.delete(id); }

    if (s.zw) this.zui.update(s.zw, (t, sub) => this.ui.banner(t, sub, 'info', 1800));
    this.tracers.set(s.bullets);
    this.syncLoot(s);
    for (const e of s.events) this.onEvent(e);

    // в игре ли я: сервер присылает только тех, кто в бою
    const me = s.players.find((p) => p.id === this.myId);
    if (me && this.ui.screen !== 'game' && s.phase === 'play') {
      this.ui.show('game'); this.input.reset(); this.input.enabled = true;
      this.lastMouseAim = null; this.chaseA = viewOf(me); this.rig.snapYaw(Math.PI / 2 - viewOf(me));
      this.ui.markMatchStart();
      setTimeout(() => this.ui.coach(true), 900);
      this.streak = 0;
      audio.matchStart();
      const map = MAPS[this.mapId];
      const team = me.tm === 't' ? 'Ты за Т (красные)' : me.tm === 'ct' ? 'Ты за КТ (синие)' : '';
      const mode = this.match?.mode ?? 'Deathmatch';
      setTimeout(() => this.ui.banner('В БОЙ!', team ? `${map?.name ?? ''} · ${team}` : `${map?.name ?? ''} · ${mode}`, 'info', 2200), 700);
    }
    if (!me && this.ui.screen === 'game') this.ui.show('menu');
    if (this.ui.screen !== 'game') this.input.enabled = false;
    if (me) {
      // кольцо обратного отсчёта, пока ждём возрождения
      this.ui.respawn(me.alive ? 0 : me.rs < 0 ? -1 : Math.max(1, me.rs));
      if (me.alive && !this.wasAlive) { audio.respawn(); this.chaseA = viewOf(me); this.rig.snapYaw(Math.PI / 2 - viewOf(me)); }
      this.wasAlive = me.alive;
    }
  }

  private posOf(e: { x: number; y: number }, h = 1): THREE.Vector3 { return new THREE.Vector3(e.x * PX, h, e.y * PX); }

  /** Видит ли меня-игрок точку (пиксели карты). Вне боя видно всё. */
  private visible(x: number, y: number): boolean {
    const me = this.state?.players.find((p) => p.id === this.myId);
    if (!me || !me.alive || !this.map || this.ui.screen !== 'game' || this.zombie) return true;
    return canSee(this.map, me.x, me.y, viewOf(me), x, y);
  }

  private onEvent(e: NetEvent): void {
    const me = this.chars.get(this.myId);
    switch (e.t) {
      case 'shot': {
        // кто стрелял: ближайший к точке выстрела персонаж
        let shooter: Character | null = null, best = 1.5;
        for (const c of this.chars.values()) { const d = Math.hypot(c.pos.x - e.x * PX, c.pos.z - e.y * PX); if (d < best && c.alive) { best = d; shooter = c; } }
        const mine = shooter?.id === this.myId;
        const vis = mine || this.visible(e.x, e.y);
        if (shooter && vis) {
          shooter.fire();
          const muzzle = shooter.muzzleWorld(new THREE.Vector3());
          const dir = new THREE.Vector3(Math.sin(shooter.aimFacing), 0, Math.cos(shooter.aimFacing));
          const heavy = e.w === 'shotgun' || e.w === 'sniper';
          this.particles.muzzle(muzzle, dir, heavy);
          if (this.quality.pointLights || mine) { this.muzzleLight.position.copy(muzzle).addScaledVector(dir, 0.3); this.muzzleLight.intensity = heavy ? 60 : 30; }
          if (mine) {
            this.lastMyShot = performance.now();
            this.vmKick = heavy ? 1.6 : 1;
            this.rig.recoil(dir, heavy ? 0.35 : 0.12);
            this.rig.shake(heavy ? 0.28 : e.w === 'rifle' ? 0.1 : 0.06);
          }
        }
        audio.shot(e.w, this.posOf(e, 1.3), mine);
        break;
      }
      case 'hit': {
        const p = this.posOf(e, 1.2);
        const onMe = e.p === this.myId;
        if (onMe || this.visible(e.x, e.y)) this.particles.hit(p);
        audio.hit(p, onMe);
        if (onMe) { this.damage = Math.min(1, this.damage + 0.55); this.rig.shake(0.35); this.hitStop = 0.05; this.ui.damage(); }
        else if (me && performance.now() - this.lastMyShot < 1200) {
          // маркер попадания — только если цель примерно на линии моего прицела
          const ang = Math.atan2(p.x - me.pos.x, p.z - me.pos.z);
          let da = ang - me.aimFacing; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
          if (Math.abs(da) < 0.4 && this.visible(e.x, e.y)) { this.ui.hitMarker(false); audio.hitMarker(); }
        }
        break;
      }
      case 'zbar': {
        const p = this.posOf(e, 0.9);
        this.particles.sparks(p, 4, '#c8945a'); this.particles.dust(p, '#6a5640');
        audio.ricochet(p);
        break;
      }
      case 'zboom': {
        const p = this.posOf(e, 0.8);
        this.particles.embers(p); this.particles.sparks(p, 10, '#ffb347');
        this.muzzleLight.position.copy(p); this.muzzleLight.intensity = 30;
        break;
      }
      case 'zbreak':
        this.rig.shake(0.8); this.ui.banner('БАРРИКАДА ПРОЛОМЛЕНА!', 'Зомби идут к тебе — отстреливайся!', 'streak', 2200);
        audio.explosion(this.rig.focusPoint);
        break;
      case 'zup': audio.pickup(); break;
      case 'death': {
        const p = this.posOf(e, 0.6);
        if (this.visible(e.x, e.y)) { this.particles.sparks(p, 16, '#ff7a3a'); this.particles.dust(p); }
        this.decals.add('scorch', p.x, p.z, 1.6);
        audio.death(p);
        break;
      }
      case 'ric': {
        const p = this.posOf(e, 1.1);
        if (this.visible(e.x, e.y)) this.particles.sparks(p, 6);
        this.decals.add('hole', p.x, p.z, 0.35);
        audio.ricochet(p);
        break;
      }
      case 'coin':
        if (e.p === this.myId && me) {
          audio.coin(); this.particles.coin(me.pos.clone().setY(1));
          // точка игрока на экране — оттуда монеты полетят к счётчику
          const sp = me.pos.clone().setY(1.2).project(this.rig.camera);
          this.ui.coinPickup((sp.x * 0.5 + 0.5) * innerWidth, (-sp.y * 0.5 + 0.5) * innerHeight);
        }
        break;
      case 'pickup':
        this.particles.pickup(this.posOf(e, 0.6));
        if (e.p === this.myId) { audio.pickup(); this.rig.shake(0.08); }
        break;
      case 'reload':
        if (e.p === this.myId || this.visible(e.x, e.y)) audio.reload(this.posOf(e, 1.2), e.p === this.myId);
        break;
      case 'portal':
        if (e.p === this.myId) {
          this.snapChase();
          this.particles.pickup(this.posOf(e, 0.4));
          audio.pickup();
          const pt = this.map?.portals?.find((q) => Math.hypot(q.tx - e.x, q.ty - e.y) < 5);
          if (pt) this.ui.banner(pt.label.replace(/ [↑↓]$/, '').toUpperCase(), 'Лестница', 'info', 1200);
        }
        break;
      case 'round': case 'go': case 'plant': case 'defuse': case 'boom': case 'roundEnd': case 'drop':
        this.onBombEvent(e);
        break;
      case 'kill':
        if (e.p === this.myId && this.zombie) { this.ui.hitMarker(true); audio.hitMarker(); break; }
        if (e.p === this.myId) {
          const now = performance.now();
          this.streak = now - this.lastKillAt < 4500 ? this.streak + 1 : 1;
          this.lastKillAt = now;
          this.ui.hitMarker(true); this.ui.kill(this.streak);
          if (this.streak > 1) audio.streak(this.streak); else audio.kill();
          this.hitStop = 0.09; this.rig.shake(0.2);
        }
        break;
    }
  }

  private footstep(pos: THREE.Vector3, mine: boolean, c: Character): void {
    if (!mine && !c.root.visible) return;
    const sand = this.surfaceAt(pos.x / PX, pos.z / PX) === 'sand';
    if (sand) {
      const side = (Math.random() < 0.5 ? -1 : 1) * 0.12;
      this.decals.add('step', pos.x + Math.cos(c.facing) * side, pos.z - Math.sin(c.facing) * side, 0.3, c.facing);
      if (this.quality.particles > 500) this.particles.dust(pos.clone().setY(0.1));
    }
    audio.footstep(pos, mine, sand ? 'sand' : 'hard');
  }

  private surfaceAt(x: number, y: number): 'sand' | 'hard' {
    if (!this.map) return 'sand';
    let t = 'sand';
    for (const f of this.map.floors) if (x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h) t = f.type;
    return t === 'sand' || t === 'darksand' ? 'sand' : 'hard';
  }

  // ===== Ящики и монеты =====

  private syncLoot(s: NetState): void {
    const seen = new Set<string>();
    for (const b of s.boxes) {
      const key = `${b.id}:${b.w}:${b.x}:${b.y}`;
      seen.add(key);
      if (this.loot.has(key)) continue;
      const g = new THREE.Group();
      g.position.set(b.x * PX, 0, b.y * PX);
      const crate = new THREE.Mesh(bevelBox(0.8, 0.55, 0.8, 0, 0, 0, 0.04), mats().oliveCrate);
      crate.castShadow = crate.receiveShadow = true;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 3.2, 20, 1, true).translate(0, 1.6, 0), createEnergyMaterial('#7ec850'));
      const weapon = createWeapon(b.w);
      weapon.scale.setScalar(1.6); weapon.position.y = 1.15;
      g.add(crate, beam, weapon);
      patchFowTree(crate);
      this.scene.add(g);
      this.loot.set(key, { group: g, weapon, beam, born: performance.now() });
    }
    for (const [k, v] of this.loot) if (!seen.has(k)) {
      v.group.removeFromParent();
      (v.beam.material as THREE.Material).dispose(); v.beam.geometry.dispose();
      this.loot.delete(k);
    }
  }

  private updateCoinsAndLoot(t: number): void {
    const coins = this.state?.coins ?? [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
    this.coins.count = Math.min(coins.length, 64);
    for (let i = 0; i < this.coins.count; i++) {
      const c = coins[i];
      const ph = i * 1.7;
      q.setFromAxisAngle(UP, t * 2.5 + ph);
      m.compose(tmpV.set(c.x * PX, 0.55 + Math.sin(t * 3 + ph) * 0.1, c.y * PX), q, s);
      this.coins.setMatrixAt(i, m);
    }
    this.coins.instanceMatrix.needsUpdate = true;
    for (const v of this.loot.values()) {
      const age = (performance.now() - v.born) / 1000;
      const k = Math.min(1, age * 2);
      v.group.scale.setScalar(0.4 + 0.6 * (1 - Math.pow(1 - k, 3))); // появление с «пружинкой»
      v.weapon.rotation.y = t * 1.6;
      v.weapon.position.y = 1.15 + Math.sin(t * 2.2) * 0.12;
    }
  }

  // ===== Карта и качество =====

  private setMap(id: string): void {
    const map = MAPS[id];
    if (!map) return;
    this.mapId = id; this.map = map;
    if (this.world) {
      this.world.group.removeFromParent();
      this.world.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        if (o instanceof THREE.PointLight) o.dispose();
      });
    }
    for (const l of this.world?.labels ?? []) l.removeFromParent();
    this.world = buildWorld(map, id, this.quality);
    for (const l of this.world.labels) this.overlayScene.add(l);
    patchFowTree(this.world.group);
    this.scene.add(this.world.group);
    const preset = map.preset ?? id;   // у случайных карт свет/цвет/звук — по теме
    this.env.apply(preset, this.quality);
    this.post.setGrade(preset);
    this.fow.setMap(map);
    this.particles.clear(); this.decals.clear();
    const spots = [
      ...this.world.fires.map((p) => ({ kind: 'fire' as const, pos: p })),
      ...this.world.fountains.map((p) => ({ kind: 'water' as const, pos: p })),
      ...this.world.machines.map((p) => ({ kind: 'machine' as const, pos: p })),
    ];
    audio.setMap(preset, spots);
    // в здании (закрытое помещение) — всегда от первого лица
    this.rig.mode = this.camModeFor();
    this.rig.update(0, new THREE.Vector3(map.w * PX / 2, 0, map.h * PX / 2), new THREE.Vector3(), true);
  }

  private setQuality(q: QualityName | 'auto'): void {
    localStorage.setItem('quality', q);
    const { preset, auto } = loadQuality();
    this.quality = preset; this.autoQuality = auto;
    this.applyQuality();
    this.ui.toast(`Графика: ${auto ? 'авто (' + preset.label.toLowerCase() + ')' : preset.label}`);
  }

  /** Пересоздаёт всё, что зависит от пресета: пиксели, постобработку, частицы, мир, контуры. */
  private applyQuality(): void {
    const q = this.quality;
    // пресет задаёт потолок плотности пикселей: на телефонах с DPR 3 это главный рычаг FPS
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio));
    this.renderer.shadowMap.enabled = q.shadows;
    // слабые пресеты — интерфейс без размытия фона и декоративных циклов
    document.body.classList.toggle('lowfx', q.name === 'low' || q.name === 'medium');
    this.post?.dispose();
    this.post = new PostFX(this.renderer, this.scene, this.rig.camera, q);
    if (this.particles) { this.particles.group.removeFromParent(); }
    this.particles = new Particles(q.particles);
    this.scene.add(this.particles.group);
    // персонажей пересоздадим при следующем состоянии (контур зависит от качества)
    for (const c of this.chars.values()) c.dispose();
    this.chars.clear();
    if (this.mapId) this.setMap(this.mapId);
    this.resize();
  }

  // ===== Вид от первого лица =====

  /** Оружие перед камерой: качается при беге, дёргается при выстреле, доворачивает к цели автоприцела. */
  private updateViewModel(dt: number, meNet: NetPlayer | undefined, inGame: boolean): void {
    const show = inGame && this.rig.mode === 'fps' && !!meNet?.alive;
    if (!show || !meNet) { if (this.vm) this.vm.visible = false; return; }
    if (!this.vm || this.vmId !== meNet.w) {
      this.vm?.removeFromParent();
      this.vm = createViewModel(meNet.w);
      this.vmId = meNet.w;
      this.vmSwap = 1;               // новое оружие «поднимается» снизу
      this.scene.add(this.vm);
    }
    this.vm.visible = true;
    const cam = this.rig.camera;
    cam.updateMatrixWorld();
    this.vmKick *= Math.pow(0.0005, dt);
    this.vmSwap = Math.max(0, this.vmSwap - dt * 2.5);
    const aimYaw = this.chars.get(this.myId)?.aimYaw ?? 0;
    const bob = this.rig.bob, ph = this.rig.bobPhase;
    // перезарядка: оружие уходит вниз и заваливается набок, затем возвращается
    const rl = meNet.rl ?? 0, rk = rl > 0 ? Math.sin(Math.min(1, rl) * Math.PI) : 0;
    this.vmReload += (rk - this.vmReload) * Math.min(1, dt * 12);
    const swap = this.vmSwap * this.vmSwap;
    // покачивание «восьмёркой» при беге, лёгкое дыхание на месте
    const breath = Math.sin(performance.now() / 1000 * 1.6) * 0.004;
    tmpV.set(0.12 + Math.cos(ph) * 0.016 * bob - this.vmReload * 0.03, -0.115 - Math.abs(Math.sin(ph)) * 0.02 * bob + breath - this.vmReload * 0.09 - swap * 0.25,
      -0.33 + this.vmKick * 0.06).applyMatrix4(cam.matrixWorld);
    this.vm.position.copy(tmpV);
    this.vm.quaternion.copy(cam.quaternion)
      .multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI + aimYaw + Math.cos(ph) * 0.02 * bob))
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.vmKick * 0.12 + this.vmReload * 0.5 + swap * 0.8, 0, -this.vmReload * 0.6)));
  }

  // ===== Режим «Бомба» =====

  private buildBomb(): THREE.MeshStandardMaterial {
    const g = this.bombView;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.38), new THREE.MeshStandardMaterial({ color: '#2d2b28', roughness: 0.7 }));
    body.position.y = 0.1; body.castShadow = true;
    g.add(body);
    for (let i = 0; i < 3; i++) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 10).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#b5542c', roughness: 0.8 }));
      stick.position.set(0, 0.24, -0.11 + i * 0.11); stick.castShadow = true;
      g.add(stick);
    }
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.14), new THREE.MeshStandardMaterial({ color: '#9fb39a', emissive: '#2f5a2f', emissiveIntensity: 0.7 }));
    pad.position.set(-0.12, 0.3, 0);
    const led = new THREE.MeshStandardMaterial({ color: '#550000', emissive: '#ff2010', emissiveIntensity: 0 });
    const ledMesh = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), led);
    ledMesh.position.set(0.15, 0.32, 0.05);
    this.bombLight.position.set(0, 0.6, 0);
    g.add(pad, ledMesh, this.bombLight);
    g.visible = false;
    this.scene.add(g);
    return led;
  }

  /** Разметка точек A/B на полу: красная рамка и крупная буква. */
  private syncSites(): void {
    const sites = this.match?.modeId === 'bomb' ? this.match.sites : null;
    const key = sites ? this.mapId + JSON.stringify(sites) : '';
    if (key === this.sitesKey) return;
    this.sitesKey = key;
    if (this.sitesView) { this.sitesView.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); }); this.sitesView.removeFromParent(); this.sitesView = null; }
    if (!sites) return;
    const g = new THREE.Group();
    for (const [name, r] of Object.entries(sites)) {
      const c = document.createElement('canvas'); c.width = 256; c.height = Math.max(64, Math.round(256 * r[3] / r[2]));
      const x = c.getContext('2d')!;
      x.strokeStyle = 'rgba(229,72,59,.85)'; x.lineWidth = 6; x.setLineDash([22, 12]);
      x.strokeRect(4, 4, c.width - 8, c.height - 8);
      x.fillStyle = 'rgba(229,72,59,.12)'; x.fillRect(4, 4, c.width - 8, c.height - 8);
      x.setLineDash([]);
      x.font = `900 ${Math.min(c.height * 0.6, 120)}px "Russo One", Inter, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = 'rgba(255,200,90,.55)'; x.fillText(name, c.width / 2, c.height / 2);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(r[2] * PX, r[3] * PX).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false }));
      m.position.set((r[0] + r[2] / 2) * PX, 0.04, (r[1] + r[3] / 2) * PX);
      m.renderOrder = 2;
      g.add(m);
    }
    this.sitesView = g;
    this.scene.add(g);
  }

  /** Где показать бомбу на миникарте: своим Т — всегда, КТ — только заложенную. */
  private bombOnMap(st: NetState, me: NetPlayer | undefined): { x: number; y: number } | null {
    const b = st.bomb;
    if (!b || b.s === 'none' || b.s === 'exploded' || b.s === 'defused') return null;
    if (b.s === 'planted') return b;
    return me?.tm === 't' ? b : null;
  }

  private updateBomb(st: NetState | null, me: NetPlayer | undefined, inGame: boolean, t: number): void {
    this.syncSites();
    const b = st?.bomb;
    const shown = !!b && (b.s === 'dropped' || b.s === 'planted' || b.s === 'defused');
    this.bombView.visible = shown;
    if (!b || !st) { this.bombLight.intensity = 0; if (inGame) this.ui.bombHud(null, false, null, 0); return; }
    this.bombView.position.set(b.x * PX, 0, b.y * PX);
    const now = this.net.serverNow();
    // писк заложенной бомбы: чем меньше осталось, тем чаще
    if (b.s === 'planted' && st.round?.ph === 'live') {
      const frac = THREE.MathUtils.clamp((b.ex - now) / (CONFIG.BOMB.timer * 1000), 0, 1);
      const interval = 0.1 + 0.9 * frac;
      if (t >= this.nextBeep) { this.nextBeep = t + interval; audio.bombBeep(this.posOf(b, 0.3)); this.bombLed.emissiveIntensity = 4; this.bombLight.intensity = 6; }
    }
    this.bombLed.emissiveIntensity *= 0.85; this.bombLight.intensity *= 0.85;
    // щелчки клавиатуры, пока кто-то закладывает или разминирует
    const actor = b.a ? st.players.find((p) => p.id === b.a) : null;
    if (actor && t >= this.nextKey && (actor.id === this.myId || this.visible(actor.x, actor.y))) { this.nextKey = t + 0.16; audio.bombKey(this.posOf(actor, 1)); }
    if (!inGame || !me) return;
    const sites = this.match?.sites ?? null;
    const r = st.round;
    let text: string | null = r ? `Раунд ${r.n}` : null;
    if (me.tm === 't') {
      if (b.s === 'carried' && b.c === this.myId) text = '💣 Бомба у тебя — неси на A или B';
      else if (b.s === 'carried') text = '💣 Бомба у союзника';
      else if (b.s === 'dropped') text = '💣 Бомба упала — подбери её';
      else if (b.s === 'planted') text = `💣 Заложена на ${b.site} — защищай`;
    } else if (me.tm === 'ct' && b.s === 'planted') text = `💣 Бомба на ${b.site}! Разминируй`;
    if (r?.ph === 'freeze') text = `Раунд ${r.n} · приготовься`;
    let act: 'plant' | 'defuse' | null = null;
    if (me.alive && r?.ph === 'live') {
      const inSite = !!sites && Object.values(sites).some((q) => me.x >= q[0] && me.x <= q[0] + q[2] && me.y >= q[1] && me.y <= q[1] + q[3]);
      if (me.tm === 't' && b.s === 'carried' && b.c === this.myId && inSite) act = 'plant';
      if (me.tm === 'ct' && b.s === 'planted' && Math.hypot(b.x - me.x, b.y - me.y) < 64) act = 'defuse';
    }
    this.ui.bombHud(text, b.s === 'planted', act, b.a === this.myId ? b.pr : 0);
  }

  private onBombEvent(e: NetEvent): void {
    const me = this.state?.players.find((p) => p.id === this.myId);
    const inGame = this.ui.screen === 'game' && !!me;
    switch (e.t) {
      case 'round':
        audio.roundStart();
        this.snapChase();   // все появились на своих спавнах — камера смотрит туда же, куда боец
        if (inGame) this.ui.banner(`РАУНД ${e.n}`, me!.tm === 't' ? 'Заложите бомбу на A или B' : 'Не дайте заложить бомбу', 'info', 2000);
        break;
      case 'go':
        if (inGame) this.ui.banner('ВПЕРЁД!', '', 'info', 900);
        break;
      case 'plant':
        audio.bombPlanted(); this.nextBeep = 0;
        if (inGame) this.ui.banner('БОМБА ЗАЛОЖЕНА', `Точка ${e.site} · ${CONFIG.BOMB.timer} сек до взрыва`, 'streak', 2200);
        break;
      case 'defuse':
        audio.bombDefused();
        if (inGame) this.ui.banner('БОМБА ОБЕЗВРЕЖЕНА', '', 'info', 2000);
        break;
      case 'boom': {
        const p = this.posOf(e, 0.8);
        this.particles.sparks(p, 120, '#ffb347'); this.particles.sparks(p, 60, '#ff5a2a');
        for (let i = 0; i < 6; i++) this.particles.dust(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 0, (Math.random() - 0.5) * 4)), '#6b5d50');
        this.decals.add('scorch', p.x, p.z, 7);
        this.muzzleLight.position.copy(p).setY(3); this.muzzleLight.intensity = 400;
        audio.explosion(p);
        const d = me ? Math.hypot(me.x - e.x, me.y - e.y) : 9999;
        this.rig.shake(d < 1500 ? 1 - d / 2000 : 0.1);
        if (d < 600) this.damage = 1;
        break;
      }
      case 'roundEnd': {
        if (!inGame) break;
        const won = me!.tm === e.w;
        const why = { boom: 'Бомба взорвалась', defuse: 'Бомба обезврежена', elim: 'Противник уничтожен', time: 'Время вышло' }[e.r];
        setTimeout(() => this.ui.banner(won ? 'РАУНД ЗА ВАМИ' : 'РАУНД ПРОИГРАН', `${why} · победа ${e.w === 't' ? 'Т' : 'КТ'}${won ? ` · +${CONFIG.BOMB.roundWin} ₵` : ''}`, won ? 'streak' : 'kill', 2600), e.r === 'boom' ? 700 : 300);
        break;
      }
      case 'drop':
        if (inGame && me!.tm === 't') this.ui.toast('Бомба упала! Подбери её');
        break;
    }
  }

  private toggleStats(on: boolean): void {
    if (on && !this.stats) {
      const wrap = document.createElement('div'); wrap.id = 'statsPanel';
      this.stats = new Stats(); this.stats.showPanel(0);
      wrap.appendChild(this.stats.dom);
      this.statsInfo = document.createElement('div'); this.statsInfo.className = 'info';
      wrap.appendChild(this.statsInfo);
      document.body.appendChild(wrap);
    } else if (!on && this.stats) {
      document.getElementById('statsPanel')?.remove();
      this.stats = null; this.statsInfo = null;
    }
  }

  /**
   * Управление в режиме «за спиной»: всё относительно взгляда бойца.
   * Левый джойстик / WASD — вперёд-назад и вбок. Правый джойстик: влево-вправо — поворот обзора,
   * стреляет автоприцел. Мышь: курсор левее/правее центра — поворот, кнопка — огонь; Q/E — поворот.
   */
  private readChase(dt: number, alive: boolean, bodyA: number): { dx: number; dy: number; ax: number; ay: number; fire: boolean } {
    const raw = this.input.read(null);
    let turn = 0, fire = false;
    const am = Input.stickVec(this.input.sticks.aim);
    if (am.len > 0) {
      turn = Math.sign(am.x) * Math.max(0, Math.abs(am.x) - 0.12) / 0.88;   // стреляет автоприцел
    } else if (this.input.mouse.used) {
      const mx = this.mouseNdc.x;
      turn = Math.abs(mx) > 0.12 ? Math.sign(mx) * Math.min(1, (Math.abs(mx) - 0.12) / 0.6) : 0;
      fire = this.input.mouse.down;
    }
    if (this.input.key('q') || this.input.key('й')) turn = -1;
    if (this.input.key('e') || this.input.key('у')) turn = 1;
    if (alive) this.chaseA += turn * Math.abs(turn) * 3.2 * dt;
    // бег — относительно того, куда смотрит камера (она за спиной бойца), взгляд — chaseA
    const fx = Math.cos(bodyA), fy = Math.sin(bodyA);
    const rx = -Math.sin(bodyA), ry = Math.cos(bodyA);
    const fwd = -raw.dy, side = raw.dx;              // джойстик вверх = вперёд
    return { dx: fx * fwd + rx * side, dy: fy * fwd + ry * side, ax: Math.cos(this.chaseA), ay: Math.sin(this.chaseA), fire };
  }

  /**
   * Схема «шутер от 3-го лица»: свайп по правой половине поворачивает камеру и бойца,
   * джойстик слева — бег относительно камеры, кнопка огня — стрельба туда, куда смотрит камера
   * (сервер слегка доводит прицел на врага рядом с перекрестием). Мышь: курсор у края — поворот, кнопка — огонь.
   */
  private readTps(dt: number, alive: boolean): { dx: number; dy: number; ax: number; ay: number; fire: boolean } {
    const raw = this.input.read(null);
    let turn = 0;
    if (this.input.mouse.used) {
      const mx = this.mouseNdc.x;
      turn = Math.abs(mx) > 0.15 ? Math.sign(mx) * Math.min(1, (Math.abs(mx) - 0.15) / 0.6) : 0;
    }
    if (this.input.key('q') || this.input.key('й')) turn = -1;
    if (this.input.key('e') || this.input.key('у')) turn = 1;
    const swipe = this.input.takeLook() * this.lookSens;
    if (alive) this.chaseA += swipe + turn * Math.abs(turn) * 3 * dt;
    const a = this.chaseA;
    const fx = Math.cos(a), fy = Math.sin(a), rx = -Math.sin(a), ry = Math.cos(a);
    const fwd = -raw.dy, side = raw.dx;
    return { dx: fx * fwd + rx * side, dy: fy * fwd + ry * side, ax: fx, ay: fy, fire: this.input.fireHeld || this.input.mouse.down };
  }
  /** чувствительность свайпа, радиан на пиксель (настройка) */
  private lookSens = 0.0065;

  /** Применить схему управления: в «шутере» камера всегда за спиной. */
  private applyScheme(): void {
    const tps = this.input.scheme === 'tps';
    this.rig.mode = this.camModeFor();
    document.body.classList.toggle('scheme-tps', tps);
    this.input.reset();
    this.snapChase();
  }

  /** Камера по настройкам: от первого лица — в любой схеме, в «шутере» иначе всегда за спиной. */
  private camModeFor(): CameraMode {
    return 'top';   // v26: камеры «сзади» и «от первого лица» убраны
  }

  /** При переключении камеры: поворот «за спиной» берём с текущего направления бойца. */
  private snapChase(): void {
    const me = this.state?.players.find((p) => p.id === this.myId);
    if (me) { this.chaseA = viewOf(me); this.rig.snapYaw(Math.PI / 2 - viewOf(me)); }
  }

  private resize(): void {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.rig.setAspect(w / h);
    this.post.setSize(w, h);
    this.particles.setViewport(h * this.renderer.getPixelRatio(), this.rig.camera.fov);
  }

  // ===== Кадр =====

  private frame(): void {
    this.timer.update();
    const rawDt = Math.min(this.timer.getDelta(), 0.1);
    this.stats?.begin();
    // hit-stop: мир на мгновение «замирает» при попадании/убийстве — сочнее ощущается удар
    let dt = rawDt;
    if (this.hitStop > 0) { this.hitStop -= rawDt; dt = rawDt * 0.08; }
    const t = (globalUniforms.uTime.value += dt);
    globalUniforms.uWind.value.set(Math.sin(t * 0.3) * 0.6 + 1, Math.cos(t * 0.21) * 0.4);

    const st = this.state;
    const meNet = st?.players.find((p) => p.id === this.myId);
    const me = this.chars.get(this.myId);
    const inGame = this.ui.screen === 'game' && !!meNet;

    // персонажи
    for (const c of this.chars.values()) {
      c.update(dt, this.rig.camera);
      const n = st?.players.find((p) => p.id === c.id);
      if (c.id !== this.myId && n && inGame && meNet?.alive) {
        // враги вне поля зрения не видны (как в 2D-версии), умирающие догорают на месте
        // свои по команде видны всегда, враги — только в поле зрения
        const ally = !!meNet.tm && n.tm === meNet.tm;
        c.root.visible = c.alive ? (ally || this.zombie || canSee(this.map!, meNet.x, meNet.y, viewOf(meNet), n.x, n.y)) : c.root.visible;
      } else if (c.alive) c.root.visible = true;
      // от первого лица своего бойца не рисуем — видно только оружие в руках
      if (c.id === this.myId && inGame && this.rig.mode === 'fps' && c.alive) c.root.visible = false;
      c.overlay.visible = c.root.visible && c.alive;
      // от первого лица имена вплотную закрывали бы полэкрана
      if (inGame && this.rig.mode === 'fps' && me && c.overlay.visible && c.pos.distanceTo(me.pos) < 4) c.overlay.visible = false;
    }

    // камера: в бою — за игроком с упреждением к прицелу; в меню — медленный облёт карты
    // «Бомба»: пока ждёшь следующего раунда, камера показывает живого союзника
    let focus = me;
    if (inGame && meNet && !meNet.alive && meNet.rs < 0) {
      const ally = st!.players.find((p) => p.alive && p.id !== this.myId && !!meNet.tm && p.tm === meNet.tm);
      if (ally) focus = this.chars.get(ally.id) ?? me;
    }
    if (inGame && me && this.zombie && this.map) {
      // «Зомби-оборона»: камера сзади-сверху над баррикадой, смотрит вверх по улице
      this.lastFocus.copy(me.pos);
      this.rig.defense(rawDt, me.pos, this.map.w * PX);
    } else if (inGame && focus && focus !== me) {
      this.lastFocus.copy(focus.pos);
      this.rig.update(rawDt, focus.pos, new THREE.Vector3(), false, this.rig.mode === 'top' ? null : focus.facing);
    } else if (inGame && me) {
      // Упреждение к прицелу. С мышью — по положению курсора на экране, а не по повороту бойца:
      // иначе камера сдвигается → точка под курсором смещается → боец поворачивается → камера снова сдвигается,
      // и персонаж начинает сам крутиться («юла»).
      const look = this.input.mouse.used && this.rig.mode === 'top'
          ? new THREE.Vector3(this.mouseNdc.x, 0, -this.mouseNdc.y).clampLength(0, 1)
          : new THREE.Vector3(Math.sin(me.facing), 0, Math.cos(me.facing));
      this.lastFocus.copy(me.pos);
      // в «шутере» камера идёт за свайпом сразу (без ожидания ответа сервера), иначе — за бойцом
      // «за спиной» и от первого лица камера поворачивается сразу по вводу (chaseA), не дожидаясь сервера —
      // и не зависит от автоприцела: он разворачивает только корпус с оружием
      const localCam = (this.input.scheme === 'tps' || this.rig.mode !== 'top') && meNet!.alive;
      const camFacing = localCam ? Math.PI / 2 - this.chaseA : me.facing;
      this.rig.update(rawDt, me.pos, meNet!.alive ? look : new THREE.Vector3(), false, camFacing);
    } else if (this.map) {
      this.menuOrbit += rawDt * 0.05;
      const cx = this.map.w * PX / 2, cz = this.map.h * PX / 2;
      const r = Math.min(cx, cz) * 0.45;
      this.lastFocus.set(cx + Math.cos(this.menuOrbit) * r, 0, cz + Math.sin(this.menuOrbit) * r);
      this.rig.update(rawDt, this.lastFocus, new THREE.Vector3());
    }

    // ввод → сервер
    if (inGame) {
      let aim: { x: number; y: number } | null = null;
      if (me && this.input.mouse.used && this.rig.mode === 'top') {
        this.ray.setFromCamera(this.mouseNdc, this.rig.camera);
        const hit = this.ray.ray.intersectPlane(this.aimPlane, tmpV);
        if (hit) {
          const ax = hit.x - me.pos.x, ay = hit.z - me.pos.z;
          // курсор прямо над бойцом — направление не определено, оставляем прежнее
          if (Math.hypot(ax, ay) > 1.2) this.lastMouseAim = { x: ax, y: ay };
          aim = this.lastMouseAim;
        }
      }
      const tps = this.input.scheme === 'tps';
      const s = tps ? this.readTps(rawDt, !!meNet?.alive)
        : this.rig.mode !== 'top' ? this.readChase(rawDt, !!meNet?.alive, this.chaseA) : this.input.read(aim);
      const act = this.ui.actHeld || this.input.key('f') || this.input.key('а');
      const reload = this.ui.reloadReq || this.input.key('r') || this.input.key('к');
      this.ui.reloadReq = false;
      const msg = `${s.dx.toFixed(2)},${s.dy.toFixed(2)},${s.ax.toFixed(3)},${s.ay.toFixed(3)},${s.fire},${tps},${act},${reload}`;
      if (msg !== this.lastInput) { this.lastInput = msg; this.net.emit('input', { dx: s.dx, dy: s.dy, ax: s.ax, ay: s.ay, fire: s.fire, assist: tps, act, reload }); }
    }
    this.updateViewModel(rawDt, meNet, inGame);
    this.updateBomb(st, meNet, inGame, t);
    this.ui.drawSticks(this.input, inGame);
    if (inGame && this.ui.coaching && this.input.sticks.move && this.input.sticks.aim) this.ui.coach(false);

    // туман войны и миникарта
    if (inGame && meNet?.alive && this.map && !this.zombie) this.fow.update(meNet.x, meNet.y, viewOf(meNet));
    else if (!inGame || this.zombie) this.fow.disable();
    if (inGame && st && this.map) {
      this.ui.hud(st, meNet, this.net.serverNow());
      this.ui.drawMinimap(this.map, meNet ?? null, this.fow.poly, st.players, st.boxes, this.myId,
        (p) => p.id === this.myId || !meNet?.alive || (!!meNet.tm && p.tm === meNet.tm) || canSee(this.map!, meNet.x, meNet.y, viewOf(meNet), p.x, p.y),
        { sites: this.match?.sites ?? null, bomb: this.bombOnMap(st, meNet) });
    }

    // эффекты
    this.updateCoinsAndLoot(t);
    this.tracers.update(dt);
    this.decals.update(dt);
    if (this.world) {
      this.particles.ambient(dt, this.world.fires, this.world.fountains, this.lastFocus, this.quality.particles >= 800);
      for (const f of this.world.flickerLights) {
        f.light.intensity = f.base * (0.75 + 0.25 * Math.sin(t * 13 + f.phase) * Math.sin(t * 7.3 + f.phase * 2));
      }
    }
    this.particles.update(dt);
    this.muzzleLight.intensity *= Math.pow(0.0005, rawDt);

    // урон: красная виньетка + аберрация; при малом HP — пульс
    this.damage = Math.max(0, this.damage - rawDt * 1.4);
    const low = meNet && meNet.alive && meNet.hp / meNet.mhp < 0.3 ? 0.25 + 0.15 * Math.sin(t * 6) : 0;
    this.post.final.uniforms.uDamage.value = Math.max(this.damage, low);
    this.updateHeat();

    // свет и небо (солнце садится по ходу матча)
    const matchK = st && this.match ? THREE.MathUtils.clamp(1 - (st.endsAt - this.net.serverNow()) / (CONFIG.MATCH_SECONDS * 1000), 0, 1) : 0;
    this.env.update(st?.phase === 'play' ? matchK : 0, this.rig.focusPoint);
    audio.setListener(this.rig.focusPoint);

    // tilt-shift размытие только для вида сверху: от первого/третьего лица картинка должна быть чёткой
    this.post.final.uniforms.uTilt.value = this.rig.mode === 'top' && this.quality.name !== 'low' ? 1 : 0;
    this.post.render(rawDt);
    this.renderer.autoClear = false;
    this.renderer.render(this.overlayScene, this.rig.camera);
    this.renderer.autoClear = true;

    // статистика и автоснижение качества
    if (this.statsInfo && this.renderer.info.render.frame % 15 === 0) {
      const i = this.renderer.info;
      this.statsInfo.textContent = `${this.quality.label}\nвызовов: ${i.render.calls}\nтреуг.: ${(i.render.triangles / 1000).toFixed(0)}k\nгеом.: ${i.memory.geometries} текст.: ${i.memory.textures}`;
      this.statsInfo.style.whiteSpace = 'pre';
    }
    this.stats?.end();
    if (this.autoQuality && this.governor.tick(rawDt) && this.quality.name !== 'low') {
      this.quality = QUALITY[lowerQuality(this.quality.name)];
      this.applyQuality();
      this.ui.toast(`FPS низкий — графика: ${this.quality.label}`);
    }
  }

  /** Искажение воздуха: до 4 ближайших костров проецируются на экран. */
  private updateHeat(): void {
    const heat = this.post.final.uniforms.uHeat.value as THREE.Vector3[];
    const fires = this.world?.fires ?? [];
    const sorted = [...fires].sort((a, b) => a.distanceToSquared(this.lastFocus) - b.distanceToSquared(this.lastFocus));
    for (let i = 0; i < 4; i++) {
      const f = sorted[i];
      if (!f || f.distanceTo(this.lastFocus) > 30) { heat[i].set(-1, -1, 0); continue; }
      tmpV.copy(f).setY(f.y + 1.4).project(this.rig.camera);
      heat[i].set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5, 0.05);
    }
  }
}
