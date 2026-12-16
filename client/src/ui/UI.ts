import type { GearId, MatchInfo, MapDef, NetPlayer, NetState, Profile, Loadout, WeaponId } from '../engine/types';
import { QUALITY, type QualityName } from '../engine/Quality';
import { STICK_R, type Input } from '../engine/Input';
import { audio } from '../audio/Audio';
import { GEAR_ICONS, WEAPON_ICONS } from './icons';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Небольшой твин чисел — деньги «набегают», а не прыгают. */
function tweenNumber(el: HTMLElement, to: number, ms = 600): void {
  const from = Number(el.dataset.v ?? to);
  el.dataset.v = String(to);
  if (from === to) { el.textContent = String(to); return; }
  const t0 = performance.now();
  const step = (now: number): void => {
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = String(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  if (to > from) { el.classList.add('bump'); setTimeout(() => el.classList.remove('bump'), 200); }
}

const TIPS = [
  'Правая половина экрана — прицел. Отклони сильнее — огонь.',
  'Стены закрывают обзор: враги за углом не видны.',
  'Стабилизатор вдвое уменьшает разброс пуль.',
  'Ящики с оружием отмечены зелёным на миникарте.',
  'После появления пару секунд действует щит.',
  'Монеты на карте — это деньги на снаряжение.',
];

export interface UIHandlers {
  play(): void;
  buy(item: string): void;
  rename(name: string): void;
  bots(n: number): void;
  quality(q: QualityName | 'auto'): void;
  stats(on: boolean): void;
  leave(): void;
}

/**
 * Весь HTML-интерфейс: загрузка, меню и магазин, настройки, HUD, миникарта, итоги, джойстики.
 * Не знает про Three.js — получает готовые данные от игры.
 */
export class UI {
  private tab: 'weapons' | 'gear' = 'weapons';
  private profile: Profile | null = null;
  private loadout: Loadout | null = null;
  private match: MatchInfo | null = null;
  private toastTimer = 0;
  private feedKey = '';
  private minimap = $<HTMLCanvasElement>('minimap');
  private mm = this.minimap.getContext('2d')!;
  private mmBase: HTMLCanvasElement | null = null;
  private joy = $<HTMLCanvasElement>('joy');
  private jctx = this.joy.getContext('2d')!;
  private lastHp = -1;
  private hitTimer = 0;
  private centerTimer = 0;
  screen: 'loading' | 'menu' | 'game' = 'loading';

  constructor(private h: UIHandlers) {
    $('loadTip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    // звуки наведения/нажатия для всех кнопок с data-sfx
    document.addEventListener('pointerover', (e) => { if ((e.target as HTMLElement).closest?.('[data-sfx], .card')) audio.hover(); });
    document.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest?.('[data-sfx]')) audio.click(); });

    const name = $<HTMLInputElement>('name');
    name.value = localStorage.getItem('name') || '';
    name.addEventListener('change', () => { const n = name.value.trim().slice(0, 16); localStorage.setItem('name', n); h.rename(n); });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); e.stopPropagation(); });

    $('botsMinus').onclick = () => h.bots((this.match?.bots ?? 0) - 1);
    $('botsPlus').onclick = () => h.bots((this.match?.bots ?? 0) + 1);
    $('btnPlay').onclick = () => h.play();
    for (const t of document.querySelectorAll<HTMLElement>('.tab')) {
      t.onclick = () => {
        this.tab = t.dataset.tab as 'weapons' | 'gear';
        document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
        this.renderShop(true);
      };
    }
    $('shopCards').addEventListener('click', (e) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('.card');
      if (c?.dataset.item) h.buy(c.dataset.item);
    });

    // настройки
    $('btnSettings').onclick = () => this.openSettings(true);
    $('btnCloseSettings').onclick = () => this.openSettings(false);
    $('settings').addEventListener('click', (e) => { if (e.target === $('settings')) this.openSettings(false); });
    const q = localStorage.getItem('quality') || 'auto';
    this.markQuality(q);
    $('qualitySeg').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-q]');
      if (!b) return;
      this.markQuality(b.dataset.q!);
      h.quality(b.dataset.q as QualityName | 'auto');
    });
    const vol = $<HTMLInputElement>('vol'), amb = $<HTMLInputElement>('amb');
    vol.value = String(Math.round(audio.volume * 100)); amb.value = String(Math.round(audio.ambience * 100));
    const showVals = (): void => { $('volV').textContent = vol.value + '%'; $('ambV').textContent = amb.value + '%'; };
    showVals();
    vol.oninput = () => { audio.setVolume(Number(vol.value) / 100); showVals(); };
    amb.oninput = () => { audio.setAmbience(Number(amb.value) / 100); showVals(); };
    const fps = $<HTMLInputElement>('fpsToggle');
    fps.checked = localStorage.getItem('stats') === '1';
    fps.onchange = () => { localStorage.setItem('stats', fps.checked ? '1' : '0'); h.stats(fps.checked); };

    $('btnMenu').onclick = () => h.leave();
    $('btnResults').onclick = () => { $('results').classList.remove('show'); };
    addEventListener('resize', () => this.resizeJoy());
    this.resizeJoy();
  }

  // ===== Загрузка =====
  setLoading(k: number, text: string): void {
    $('loadBar').style.width = `${Math.round(k * 100)}%`;
    $('loadText').textContent = text;
  }

  // ===== Экраны =====
  show(screen: 'menu' | 'game'): void {
    this.screen = screen;
    $('loading').classList.remove('show');
    $('menu').classList.toggle('show', screen === 'menu');
    $('hud').classList.toggle('show', screen === 'game');
    document.body.classList.toggle('ingame', screen === 'game');
    if (screen === 'menu') this.renderShop(true);
  }

  private openSettings(on: boolean): void { $('settings').classList.toggle('show', on); }
  private markQuality(q: string): void {
    document.querySelectorAll<HTMLElement>('#qualitySeg [data-q]').forEach((b) => b.classList.toggle('on', b.dataset.q === q));
  }

  status(text: string): void { $('status').textContent = text; }

  toast(text: string): void {
    const t = $('toast');
    t.textContent = text; t.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('on'), 2200);
    if (/Не хватает/.test(text)) audio.error();
  }

  /** Крупная надпись по центру (смерть, начало матча). */
  center(html: string, ms = 1600): void {
    const c = $('centerMsg');
    c.innerHTML = html; c.classList.add('on');
    clearTimeout(this.centerTimer);
    if (ms > 0) this.centerTimer = window.setTimeout(() => c.classList.remove('on'), ms);
  }
  hideCenter(): void { $('centerMsg').classList.remove('on'); }

  // ===== Профиль, покупки, матч =====
  setProfile(p: Profile): void {
    const first = !this.profile;
    this.profile = p;
    tweenNumber($('money'), p.money, first ? 0 : 600);
    tweenNumber($('hudMoney'), p.money, first ? 0 : 400);
    $('stats').innerHTML = [['Убийств', p.kills], ['Смертей', p.deaths], ['Матчей', p.matches], ['Побед', p.wins]]
      .map(([l, v]) => `<div><b>${v}</b><small>${l}</small></div>`).join('');
    const name = $<HTMLInputElement>('name');
    if (document.activeElement !== name) name.value = p.name;
    this.renderShop(false);
  }

  setLoadout(l: Loadout): void {
    const changed = this.loadout && (this.loadout.weapon !== l.weapon || this.loadout.gear.join() !== l.gear.join());
    this.loadout = l;
    if (changed) audio.buy();
    this.renderShop(false);
  }

  setMatch(m: MatchInfo): void {
    this.match = m;
    const map = MAPS[m.map];
    $('mapName').textContent = map?.name ?? m.map;
    $('mapDesc').textContent = map?.desc ?? '';
    $('mapNext').textContent = m.nextMap && MAPS[m.nextMap] ? `Следующая: ${MAPS[m.nextMap].name}` : '';
    $('hudMap').textContent = map ? `${map.name} · Deathmatch` : '';
    $('botsN').textContent = String(m.bots);
    const playing = m.phase === 'play';
    ($('btnPlay') as HTMLButtonElement).disabled = !playing;
    $('playHint').textContent = playing ? `Deathmatch · ${Math.round(CONFIG.MATCH_SECONDS / 60)} мин` : 'Идёт подведение итогов…';
    if (map) this.drawMapThumb(map);
  }

  private renderShop(animate: boolean): void {
    if (!this.profile || !this.loadout) return;
    const money = this.profile.money;
    const box = $('shopCards');
    let html = '';
    if (this.tab === 'weapons') {
      const maxDps = Math.max(...Object.values(CONFIG.WEAPONS).map((w) => (w.dmg * w.pellets) / w.delay));
      for (const [id, w] of Object.entries(CONFIG.WEAPONS) as [WeaponId, typeof CONFIG.WEAPONS[WeaponId]][]) {
        const owned = this.loadout.weapon === id;
        const dps = (w.dmg * w.pellets) / w.delay;
        const acc = 1 - Math.min(1, w.spread / 0.3);
        const range = Math.min(1, (w.speed * w.life) / 1200);
        html += `<button class="card ${owned ? 'owned' : ''} ${!owned && w.price > money + CONFIG.WEAPONS[this.loadout.weapon].price ? 'poor' : ''}" data-item="${id}">
          ${WEAPON_ICONS[id]}<b>${w.name}</b><span class="price">${w.price ? w.price + ' ₵' : 'Бесплатно'}</span>
          <span class="meter">Урон/с<i style="--v:${Math.round((dps / maxDps) * 100)}%"></i></span>
          <span class="meter">Точность<i style="--v:${Math.round(acc * 100)}%"></i></span>
          <span class="meter">Дальность<i style="--v:${Math.round(range * 100)}%"></i></span>
          <span class="meter">Скорость<i style="--v:${Math.round(w.speedMul * 90)}%"></i></span></button>`;
      }
    } else {
      for (const [id, g] of Object.entries(CONFIG.GEAR) as [GearId, typeof CONFIG.GEAR[GearId]][]) {
        const owned = this.loadout.gear.includes(id);
        html += `<button class="card ${owned ? 'owned' : ''} ${!owned && g.price > money ? 'poor' : ''}" data-item="${id}">
          ${GEAR_ICONS[id]}<b>${g.name}</b><span class="price">${g.price} ₵</span><span class="desc">${g.desc}</span></button>`;
      }
    }
    box.innerHTML = html;
    if (!animate) box.querySelectorAll<HTMLElement>('.card').forEach((c) => (c.style.animation = 'none'));
    else box.querySelectorAll<HTMLElement>('.card').forEach((c, i) => (c.style.animationDelay = `${i * 40}ms`));
  }

  /** Маленькое превью карты в меню. */
  private drawMapThumb(map: MapDef): void {
    const c = $<HTMLCanvasElement>('mapThumb'), g = c.getContext('2d')!;
    const s = Math.min(c.width / map.w, c.height / map.h);
    g.clearRect(0, 0, c.width, c.height);
    g.save(); g.translate((c.width - map.w * s) / 2, (c.height - map.h * s) / 2); g.scale(s, s);
    g.fillStyle = '#c9a66b'; g.fillRect(0, 0, map.w, map.h);
    const FC: Record<string, string> = { sand: '#d9b26f', darksand: '#b8915a', stone: '#9d9886', concrete: '#8e8f86', tiles: '#a88f74', asphalt: '#4e5258', metal: '#6b737a' };
    for (const f of map.floors) { g.fillStyle = FC[f.type] ?? '#999'; g.fillRect(f.x, f.y, f.w, f.h); }
    g.fillStyle = '#3a2e4f';
    for (const w of map.walls) g.fillRect(w.x, w.y, w.w, w.h);
    g.restore();
    this.mmBase = null;
  }

  // ===== HUD =====
  hud(st: NetState, me: NetPlayer | undefined, now: number): void {
    const left = Math.max(0, Math.ceil((st.endsAt - now) / 1000));
    const t = $('timer');
    t.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    t.classList.toggle('urgent', st.phase === 'play' && left <= 15);
    if (me) {
      $('hudK').textContent = String(me.k); $('hudD').textContent = String(me.d);
      if (me.hp !== this.lastHp) {
        this.lastHp = me.hp;
        const k = Math.max(0, me.hp / me.mhp) * 100;
        $('hpFill').style.width = `${k}%`; $('hpGhost').style.width = `${k}%`;
        $('hpText').textContent = String(me.hp);
        $('hpText').parentElement!.parentElement!.classList.toggle('low', k < 30);
      }
      const wi = $('weaponIcon');
      if (wi.dataset.w !== me.w) { wi.dataset.w = me.w; wi.innerHTML = WEAPON_ICONS[me.w]; $('weaponName').textContent = CONFIG.WEAPONS[me.w].name; }
    }
    const key = st.feed.join('|');
    if (key !== this.feedKey) {
      this.feedKey = key;
      $('feed').innerHTML = st.feed.map((f) => `<li>${f.replace(/[<>&]/g, '')}</li>`).join('');
    }
  }

  hitMarker(kill: boolean): void {
    const h = $('hitmark');
    h.classList.toggle('kill', kill); h.classList.add('on');
    clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => h.classList.remove('on'), kill ? 300 : 120);
  }

  /**
   * Миникарта: статичный слой карты рисуется один раз, сверху — конус обзора и точки.
   * @param visible кого видно (свои + в поле зрения)
   */
  drawMinimap(map: MapDef, me: { x: number; y: number } | null, poly: [number, number][], players: NetPlayer[], boxes: { x: number; y: number }[], myId: string, visible: (p: NetPlayer) => boolean): void {
    const c = this.minimap, g = this.mm, dpr = Math.min(2, devicePixelRatio);
    const W = c.clientWidth * dpr, H = c.clientHeight * dpr;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; this.mmBase = null; }
    const s = Math.min(W / map.w, H / map.h) * 0.92, ox = (W - map.w * s) / 2, oy = (H - map.h * s) / 2;
    if (!this.mmBase) {
      const b = document.createElement('canvas'); b.width = W; b.height = H;
      const bg = b.getContext('2d')!;
      bg.fillStyle = 'rgba(217,178,111,.45)'; bg.fillRect(ox, oy, map.w * s, map.h * s);
      bg.fillStyle = 'rgba(30,24,40,.95)';
      for (const w of map.walls) bg.fillRect(ox + w.x * s, oy + w.y * s, Math.max(1, w.w * s), Math.max(1, w.h * s));
      this.mmBase = b;
    }
    g.clearRect(0, 0, W, H);
    g.drawImage(this.mmBase, 0, 0);
    if (me && poly.length) {
      g.fillStyle = 'rgba(255,240,200,.25)';
      g.beginPath();
      poly.forEach(([x, y], i) => (i ? g.lineTo(ox + x * s, oy + y * s) : g.moveTo(ox + x * s, oy + y * s)));
      g.closePath(); g.fill();
    }
    g.fillStyle = '#7ec850';
    for (const b of boxes) { g.fillRect(ox + b.x * s - 2 * dpr, oy + b.y * s - 2 * dpr, 4 * dpr, 4 * dpr); }
    for (const p of players) {
      if (!p.alive || !visible(p)) continue;
      const mine = p.id === myId;
      g.fillStyle = mine ? '#fff' : p.color;
      g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = dpr;
      g.beginPath(); g.arc(ox + p.x * s, oy + p.y * s, (mine ? 3.5 : 3) * dpr, 0, Math.PI * 2); g.fill(); g.stroke();
    }
  }

  // ===== Джойстики =====
  private resizeJoy(): void {
    const dpr = Math.min(2, devicePixelRatio);
    this.joy.width = innerWidth * dpr; this.joy.height = innerHeight * dpr;
    this.jctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  drawSticks(input: Input, visible: boolean): void {
    const g = this.jctx;
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (!visible) return;
    const draw = (s: { sx: number; sy: number; x: number; y: number } | null, color: string, fire: boolean): void => {
      if (!s) return;
      g.lineWidth = 2;
      g.fillStyle = 'rgba(20,20,35,.25)'; g.strokeStyle = 'rgba(255,255,255,.35)';
      g.beginPath(); g.arc(s.sx, s.sy, STICK_R, 0, Math.PI * 2); g.fill(); g.stroke();
      // зона огня — внутреннее кольцо
      g.strokeStyle = 'rgba(255,255,255,.15)';
      g.beginPath(); g.arc(s.sx, s.sy, STICK_R * 0.35, 0, Math.PI * 2); g.stroke();
      let dx = s.x - s.sx, dy = s.y - s.sy; const l = Math.hypot(dx, dy);
      if (l > STICK_R) { dx *= STICK_R / l; dy *= STICK_R / l; }
      g.fillStyle = fire ? 'rgba(229,72,59,.85)' : color;
      g.beginPath(); g.arc(s.sx + dx, s.sy + dy, 24, 0, Math.PI * 2); g.fill();
    };
    draw(input.sticks.move, 'rgba(255,255,255,.7)', false);
    draw(input.sticks.aim, 'rgba(242,163,58,.85)', input.firing);
  }

  // ===== Итоги =====
  results(m: MatchInfo, myName: string): void {
    if (!m.results) return;
    const rows = m.results.map((r, i) => `<tr class="${!r.bot && r.name === myName ? 'me' : ''}" style="animation-delay:${i * 70}ms">
      <td>${i + 1}</td><td><span class="dot" style="background:${r.color}"></span>${r.name.replace(/[<>&]/g, '')}${r.bot ? ' 🤖' : ''}</td><td>${r.kills}</td><td>${r.deaths}</td></tr>`).join('');
    $('resTable').innerHTML = `<tr><th>#</th><th>Игрок</th><th>Убийств</th><th>Смертей</th></tr>${rows}`;
    const winner = m.results[0];
    const iWon = !!winner && !winner.bot && winner.name === myName;
    $('resTitle').textContent = iWon ? 'Победа!' : 'Итоги матча';
    $('resNext').textContent = MAPS[m.nextMap] ? `Следующая карта: ${MAPS[m.nextMap].name}` : '';
    $('results').classList.add('show');
    audio.matchEnd(iWon);
  }
}

export { QUALITY };
