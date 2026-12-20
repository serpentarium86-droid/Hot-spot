import type { GearId, MatchInfo, MapDef, NetPlayer, NetState, Profile, Loadout, WeaponId } from '../engine/types';
import { QUALITY, type QualityName } from '../engine/Quality';
import { STICK_R, type Input } from '../engine/Input';
import { audio } from '../audio/Audio';
import { getServer, isNative, isOffline, setNetMode, setServer } from '../engine/ServerUrl';
import { GEAR_ICONS, WEAPON_ICONS, loadIconOverrides } from './icons';
import { countTo, DUR, EASE, flyCoins, floatText, installRipples, pop, reduced, shake, sparkle } from './motion';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Деньги «набегают», а не прыгают; рост подчёркивается пружинкой. */
function tweenNumber(el: HTMLElement, to: number, ms = 600): void {
  const from = Number(el.dataset.v ?? to);
  countTo(el, to, ms);
  if (to > from) pop(el, 1.3);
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
  /** сгенерировать случайную карту темы ('' — любая) */
  genMap(theme: string): void;
  buy(item: string): void;
  rename(name: string): void;
  bots(n: number): void;
  quality(q: QualityName | 'auto'): void;
  stats(on: boolean): void;
  leave(): void;
  camera(mode: 'top' | 'chase' | 'fps'): void;
  map(id: string): void;
  mode(m: 'dm' | 'team' | 'bomb'): void;
  scheme(s: 'classic' | 'tps'): void;
  sens(v: number): void;
  zoom(z: number): void;
}

/** Звания за убийства за всё время: [сколько нужно, название]. */
const RANKS: [number, string][] = [
  [0, 'Новобранец'], [5, 'Рядовой'], [15, 'Ефрейтор'], [30, 'Сержант'], [60, 'Старшина'],
  [100, 'Лейтенант'], [170, 'Капитан'], [260, 'Майор'], [400, 'Полковник'], [600, 'Генерал'],
];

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
  private lastItem = '';
  private bannerAnim: Animation | null = null;
  private moneyAtStart = -1;
  private lastLeft = -1;
  screen: 'loading' | 'menu' | 'game' = 'loading';

  constructor(private h: UIHandlers) {
    $('loadTip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    // звуки наведения/нажатия для всех кнопок с data-sfx
    document.addEventListener('pointerover', (e) => { if ((e.target as HTMLElement).closest?.('[data-sfx], .card')) audio.hover(); });
    document.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest?.('[data-sfx]')) audio.click(); });
    installRipples('[data-sfx], .card');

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
        this.moveTabIndicator();
        this.renderShop(true);
      };
    }
    $('shopCards').addEventListener('click', (e) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('.card');
      if (c?.dataset.item) { this.lastItem = c.dataset.item; h.buy(c.dataset.item); }
    });

    // настройки
    $('btnSettings').onclick = () => this.openSettings(true);
    $('btnCloseSettings').onclick = () => this.openSettings(false);
    $('settings').addEventListener('click', (e) => { if (e.target === $('settings')) this.openSettings(false); });
    // одиночная игра (ядро на телефоне) или по сети
    const offline = isOffline();
    for (const b of $('netSeg').querySelectorAll<HTMLElement>('[data-net]')) b.classList.toggle('on', (b.dataset.net === 'offline') === offline);
    $('netSeg').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-net]');
      if (!b || (b.dataset.net === 'offline') === offline) return;
      setNetMode(b.dataset.net as 'offline' | 'online');
      const u = new URL(location.href); u.searchParams.delete('offline'); u.searchParams.delete('server');
      location.replace(u.toString());
    });
    // приложение (APK): поле адреса сервера (для игры по сети), 2D-версии внутри нет
    if (isNative()) $('classicHint').hidden = true;
    if (isNative() && !offline) {
      $('serverField').hidden = false;
      const inp = $('serverInput') as HTMLInputElement;
      inp.value = getServer().replace(/^https:\/\//, '');
      $('btnServer').onclick = () => { setServer(inp.value); location.reload(); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnServer').click(); });
    }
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

    // камера: переключатель в меню и в настройках, отдаление — ползунком
    const markCam = (m: string): void => document.querySelectorAll<HTMLElement>('[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === m));
    const savedCam = localStorage.getItem('cam');
    markCam(savedCam === 'chase' || savedCam === 'fps' ? savedCam : 'top');
    document.querySelectorAll<HTMLElement>('.camSeg').forEach((seg) => seg.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cam]');
      if (!b) return;
      const m = b.dataset.cam as 'top' | 'chase' | 'fps';
      markCam(m); h.camera(m);
      this.toast(m === 'fps' ? 'Вид от первого лица: правый палец влево-вправо — поворот' : m === 'chase' ? 'Камера за спиной: правый палец влево-вправо — поворот' : 'Камера сверху');
    }));
    // схема управления
    const markScheme = (sc: string): void => {
      document.querySelectorAll<HTMLElement>('[data-scheme]').forEach((b) => b.classList.toggle('on', b.dataset.scheme === sc));
      // в «шутере» камера за спиной или от первого лица — кнопку «Сверху» прячем
      document.body.classList.toggle('menu-tps', sc === 'tps');
      if (sc === 'tps' && localStorage.getItem('cam') !== 'fps') markCam('chase');
      if (sc !== 'tps') { const c = localStorage.getItem('cam'); markCam(c === 'chase' || c === 'fps' ? c : 'top'); }
    };
    markScheme(localStorage.getItem('scheme') === 'tps' ? 'tps' : 'classic');
    document.querySelector('.schemeSeg')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-scheme]');
      if (!b) return;
      const sc = b.dataset.scheme as 'classic' | 'tps';
      markScheme(sc); h.scheme(sc);
      this.toast(sc === 'tps' ? 'Шутер: джойстик слева, свайп справа — обзор, кнопка — огонь' : 'Автоприцел: правый джойстик — куда смотреть, огонь сам');
    });
    const sens = $<HTMLInputElement>('sens');
    sens.value = String(Math.round((Number(localStorage.getItem('lookSens')) || 0.0065) * 10000));
    const showSens = (): void => { $('sensV').textContent = Math.round(Number(sens.value) / 65 * 100) + '%'; };
    showSens();
    sens.oninput = () => { showSens(); h.sens(Number(sens.value) / 10000); };

    const zoom = $<HTMLInputElement>('zoom');
    zoom.value = String(Math.round(Math.min(1.6, Math.max(0.8, Number(localStorage.getItem('camZoom')) || 1.15)) * 100));
    const showZoom = (): void => { $('zoomV').textContent = zoom.value + '%'; };
    showZoom();
    zoom.oninput = () => { showZoom(); h.zoom(Number(zoom.value) / 100); };

    // ручной выбор карты: стрелки листают список, сервер сразу начинает матч на ней
    // (если в бою нет других людей) или ставит её следующей
    const pick = (step: number): void => {
      const order = MAP_ORDER;
      const cur = this.chosenMap ?? this.match?.map ?? order[0];
      const id = order[(order.indexOf(cur) + step + order.length) % order.length];
      this.chosenMap = id;
      $('mapPick').textContent = MAPS[id]?.name ?? id;
      h.map(id);
    };
    $('mapPrev').onclick = () => pick(-1);
    $('mapNextBtn').onclick = () => pick(1);

    // свои картинки оружия и снаряжения (custom/icons/*.png), если они есть
    loadIconOverrides(() => { $('kit').dataset.k = ''; this.renderShop(false); });

    document.querySelector('.modeSeg')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]');
      if (!b) return;
      const m = b.dataset.mode as 'dm' | 'team' | 'bomb';
      document.querySelectorAll<HTMLElement>('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      h.mode(m);
      this.toast(m === 'bomb' ? 'Бомба: Т закладывают на A или B, КТ мешают и разминируют. Раунды до 5 побед' : m === 'team' ? 'Командный бой: Т против КТ, боты делятся поровну' : 'Все против всех');
    });

    $('btnMenu').onclick = () => h.leave();
    // выбор карты: «Постоянные» и «Случайная»
    document.querySelector('.mapsSeg')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-maps]');
      if (b) this.openMaps(b.dataset.maps as 'fixed' | 'random');
    });
    document.querySelector('.mapTabs')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mtab]');
      if (b) this.openMaps(b.dataset.mtab as 'fixed' | 'random');
    });
    $('mapGrid').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.map-tile');
      if (!b) return;
      if (b.dataset.map) {
        this.chosenMap = b.dataset.map;
        $('mapPick').textContent = MAPS[b.dataset.map]?.name ?? '';
        h.map(b.dataset.map);
        this.toast(`Карта: ${MAPS[b.dataset.map].name}`);
      } else {
        const t = b.dataset.theme ?? '';
        h.genMap(t);
        this.toast(`Генерирую карту${t ? ': ' + MAP_THEMES[t].label : ''}…`);
      }
      this.openMaps(null);
    });
    $('btnCloseMaps').onclick = () => this.openMaps(null);
    $('mapSheet').addEventListener('click', (e) => { if (e.target === $('mapSheet')) this.openMaps(null); });
    $('reloadBtn').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.reloadReq = true; pop($('reloadBtn'), 1.2); });
    // кнопка «Заложить/Разминировать»: работает, пока палец на ней
    const act = $('actBtn');
    act.addEventListener('pointerdown', (e) => { e.preventDefault(); this.actHeld = true; act.setPointerCapture(e.pointerId); act.classList.add('held'); });
    const up = (): void => { this.actHeld = false; act.classList.remove('held'); };
    act.addEventListener('pointerup', up); act.addEventListener('pointercancel', up); act.addEventListener('lostpointercapture', up);
    $('coachOk').onclick = () => this.coach(false);
    $('btnTutorial').onclick = () => { localStorage.removeItem('tutorialDone'); this.openSettings(false); this.toast('Подсказки появятся в начале боя'); };
    $('btnResults').onclick = () => { $('results').classList.remove('show'); };
    addEventListener('resize', () => { this.resizeJoy(); this.moveTabIndicator(); });
    this.resizeJoy();
  }

  // ===== Загрузка =====
  setLoading(k: number, text: string): void {
    $('loadBar').style.width = `${Math.round(k * 100)}%`;
    $('loadText').textContent = text;
  }

  // ===== Экраны =====
  show(screen: 'menu' | 'game'): void {
    const from = this.screen;
    if (from === screen) return;
    const apply = (): void => {
      this.screen = screen;
      $('loading').classList.remove('show');
      $('menu').classList.toggle('show', screen === 'menu');
      $('hud').classList.toggle('show', screen === 'game');
      document.body.classList.toggle('ingame', screen === 'game');
      if (screen === 'menu') { this.renderShop(true); requestAnimationFrame(() => this.moveTabIndicator()); this.respawn(0); }
    };
    // в бой и из боя — через «шторку», экран меняется, пока она закрывает кадр
    if (from !== 'loading' && !reduced()) {
      const w = $('wipe');
      w.classList.remove('run'); void w.offsetWidth; w.classList.add('run');
      this.screen = screen; // чтобы повторный вызов во время шторки ничего не делал
      setTimeout(apply, 330);
      setTimeout(() => w.classList.remove('run'), 950);
    } else apply();
  }

  /** Подложка вкладок плавно переезжает под активную. */
  private moveTabIndicator(): void {
    const on = document.querySelector<HTMLElement>('.tab.on'), ind = $('tabInd');
    if (!on) return;
    ind.style.width = `${on.offsetWidth}px`;
    ind.style.transform = `translateX(${on.offsetLeft}px)`;
  }

  /** Окно выбора карты: постоянные карты списком, случайные — плитками тем. */
  private openMaps(tab: 'fixed' | 'random' | null): void {
    $('mapSheet').classList.toggle('show', !!tab);
    if (!tab) return;
    document.querySelectorAll<HTMLElement>('[data-mtab]').forEach((b) => b.classList.toggle('on', b.dataset.mtab === tab));
    const grid = $('mapGrid');
    const esc = (t: string): string => t.replace(/[<>&]/g, '');
    if (tab === 'fixed') {
      $('mapSheetHint').textContent = 'Карты, сделанные вручную. Нажми — и следующий бой пройдёт на ней.';
      grid.innerHTML = MAP_ORDER.map((id) => `<button class="map-tile${this.match?.map === id ? ' on' : ''}" data-map="${id}" data-sfx><b>${esc(MAPS[id].name)}</b><small>${esc(MAPS[id].desc)}</small></button>`).join('');
    } else {
      $('mapSheetHint').textContent = 'Игра каждый раз строит новую карту. В здании бой идёт от первого лица, между этажами — лестницы.';
      const icons: Record<string, string> = { jungle: '🌴', desert: '🏜️', arctic: '❄️', moon: '🌕', mars: '🪐', building: '🏢' };
      const descs: Record<string, string> = { jungle: 'Деревья, руины храма', desert: 'Барханы, дома, пальмы', arctic: 'Снег, торосы, станция', moon: 'Валуны, база, чёрное небо', mars: 'Красные скалы, марсоходы', building: 'Этажи, кабинеты, коридоры' };
      grid.innerHTML = `<button class="map-tile theme any" data-theme="" data-sfx><i>🎲</i><b>Любая</b><small>Сюрприз</small></button>` +
        THEME_IDS.map((t) => `<button class="map-tile theme ${t}" data-theme="${t}" data-sfx><i>${icons[t]}</i><b>${MAP_THEMES[t].label}</b><small>${descs[t]}</small></button>`).join('');
    }
  }

  openSettings(on: boolean): void {
    $('settings').classList.toggle('show', on);
    $('btnSettings').classList.toggle('on', on);
  }

  /**
   * Обучение управлению: показывается в первом бою (и по кнопке в настройках).
   * Прячется по «Понятно» или само, когда игрок попробовал оба джойстика.
   */
  coach(on: boolean): void {
    const c = $('coach');
    if (on && localStorage.getItem('tutorialDone')) return;
    c.classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
    const tps = localStorage.getItem('scheme') === 'tps';
    const chase = tps || localStorage.getItem('cam') === 'chase' || localStorage.getItem('cam') === 'fps';
    c.querySelector('.zone.move span')!.textContent = tps ? 'Джойстик в левом углу: вверх — вперёд, в стороны — шаг вбок' : chase ? 'Левый палец: вверх — вперёд, в стороны — шаг вбок' : 'Левый палец — в любом месте левой половины';
    c.querySelector('.zone.aim b')!.textContent = tps ? 'Обзор и огонь' : chase ? 'Поворот обзора' : 'Направление обзора';
    c.querySelector('.zone.aim span')!.textContent = tps ? 'Веди пальцем по правой половине — камера поворачивается. Кнопка с пулей — огонь, её тоже можно тянуть'
      : chase ? 'Правый палец влево-вправо — поворот. Стреляет боец сам, когда видит врага'
      : 'Правый палец — куда смотреть. Боец сам наводится и стреляет, когда враг в поле зрения';
    c.querySelector('.zone.pc span')!.innerHTML = chase
      ? '<kbd>W</kbd><kbd>S</kbd> — вперёд/назад · <kbd>A</kbd><kbd>D</kbd> — вбок · мышь влево-вправо или <kbd>Q</kbd><kbd>E</kbd> — поворот · кнопка мыши — огонь'
      : '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> — бег · мышь — прицел · кнопка мыши — огонь';
    c.classList.toggle('on', on);
    if (!on) localStorage.setItem('tutorialDone', '1');
  }
  get coaching(): boolean { return $('coach').classList.contains('on'); }
  private markQuality(q: string): void {
    document.querySelectorAll<HTMLElement>('#qualitySeg [data-q]').forEach((b) => b.classList.toggle('on', b.dataset.q === q));
  }

  status(text: string): void { $('status').textContent = text; }

  /** Уведомление: тип (успех / ошибка / инфо) определяется по тексту сервера. */
  toast(text: string): void {
    const t = $('toast');
    const kind = /Не хватает|не удалось|ошибк/i.test(text) ? 'error' : /Подобрано|куплено|сохран/i.test(text) ? 'success' : 'info';
    t.className = `on ${kind}`;
    $('toastText').textContent = text;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('on'), 2200);
    pop(t, 1.06);
    if (/Не хватает/.test(text)) {
      audio.error();
      shake(document.querySelector(`.card[data-item="${this.lastItem}"]`), 7);
      shake($('money').parentElement, 5);
    }
  }


  // ===== Профиль, покупки, матч =====
  /** рекорд «Зомби-обороны» (номер волны) */
  private get zbest(): number { return this.profile?.zbest ?? 0; }

  setProfile(p: Profile): void {
    const first = !this.profile;
    this.profile = p;
    tweenNumber($('money'), p.money, first ? 0 : 600);
    tweenNumber($('hudMoney'), p.money, first ? 0 : 400);
    $('stats').innerHTML = [['Убийств', p.kills], ['Смертей', p.deaths], ['Матчей', p.matches], ['Побед', p.wins]]
      .map(([l, v]) => `<div><b>${v}</b><small>${l}</small></div>`).join('');
    this.renderRank(p.kills);
    const name = $<HTMLInputElement>('name');
    if (document.activeElement !== name) name.value = p.name;
    this.renderShop(false);
    this.updateEarned();
  }

  setLoadout(l: Loadout): void {
    const changed = this.loadout && (this.loadout.weapon !== l.weapon || this.loadout.gear.join() !== l.gear.join());
    this.loadout = l;
    this.renderShop(false);
    if (changed) {
      audio.buy();
      // подтверждение покупки: карточка пружинит, вокруг неё искры
      const card = document.querySelector<HTMLElement>(`.card[data-item="${this.lastItem}"]`);
      if (card) {
        pop(card, 1.06);
        if (card.classList.contains('owned')) { sparkle(card, 12); card.classList.add('just-bought'); setTimeout(() => card.classList.remove('just-bought'), 900); }
      }
    }
  }

  setMatch(m: MatchInfo): void {
    this.match = m;
    const map = MAPS[m.map];
    $('mapName').textContent = map?.name ?? m.map;
    $('mapDesc').textContent = map?.desc ?? '';
    $('mapNext').textContent = m.nextMap && MAPS[m.nextMap] ? `Следующая: ${MAPS[m.nextMap].name}` : '';
    // выбранная карта уже идёт — выбор выполнен; стоит следующей — показываем её
    if (this.chosenMap === m.map || (this.chosenMap && this.chosenMap !== m.nextMap)) this.chosenMap = null;
    $('mapPick').textContent = MAPS[this.chosenMap ?? m.map]?.name ?? '—';
    if (this.chosenMap) $('mapNext').textContent = `Следующая (выбрана): ${MAPS[this.chosenMap].name}`;
    $('hudMap').textContent = map ? `${map.name} · Deathmatch` : '';
    const gen = m.map.startsWith('gen:');
    document.querySelectorAll<HTMLElement>('[data-maps]').forEach((b) => b.classList.toggle('on', (b.dataset.maps === 'random') === gen));
    $('botsN').textContent = String(m.bots);
    ($('botsMinus') as HTMLButtonElement).disabled = m.bots <= 0;
    ($('botsPlus') as HTMLButtonElement).disabled = m.bots >= 8;
    const nm = m.nextMode ?? m.modeId ?? 'dm';
    document.querySelectorAll<HTMLElement>('[data-mode]').forEach((x) => x.classList.toggle('on', x.dataset.mode === nm));
    if (m.modeId === 'zombie') $('mapNext').textContent = '';
    if (nm !== m.modeId) $('mapNext').textContent += ` · режим: ${nm === 'bomb' ? 'Бомба' : nm === 'team' ? 'Команды' : 'Все на всех'}`;
    $('hudMap').textContent = map ? `${map.name} · ${m.mode}` : '';
    const playing = m.phase === 'play';
    ($('btnPlay') as HTMLButtonElement).disabled = !playing;
    $('playHint').textContent = !playing ? 'Идёт подведение итогов…'
      : m.modeId === 'zombie' ? `Волны зомби · рекорд: волна ${this.zbest}` : m.modeId === 'bomb' ? `Бомба · до ${m.winRounds ?? 5} побед` : `${m.mode} · ${Math.round(CONFIG.MATCH_SECONDS / 60)} мин`;
    if (map) this.drawMapThumb(map);
  }

  /** Звание, значок с полосками и прогресс до следующего. */
  private renderRank(kills: number): void {
    let i = 0;
    while (i + 1 < RANKS.length && kills >= RANKS[i + 1][0]) i++;
    const [from, name] = RANKS[i];
    const next = RANKS[i + 1];
    const el = $('rankName');
    if (el.textContent !== name && this.rankShown) { pop($('rank'), 1.25); this.toast(`Новое звание: ${name}!`); }
    this.rankShown = true;
    el.textContent = name;
    // значок: шеврон-полоски по номеру звания (до 3), звёзды у офицеров
    const stripes = Math.min(3, i), stars = Math.max(0, i - 4);
    let svg = '<svg viewBox="0 0 40 40"><path d="M20 2l15 6v12c0 9-7 15-15 18C12 35 5 29 5 20V8z" fill="url(#hs-gold)" stroke="#2a2230" stroke-width="2"/>';
    for (let k = 0; k < stripes; k++) svg += `<path d="M11 ${15 + k * 6}l9 5 9-5" stroke="#2a2230" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    for (let k = 0; k < stars; k++) {
      const cx = 20 + (k - (stars - 1) / 2) * 7.5, cy = stars > 3 ? 14 : 18;
      svg += `<path d="M${cx} ${cy - 4}l1.2 2.6 2.8.3-2.1 1.9.6 2.8-2.5-1.4-2.5 1.4.6-2.8-2.1-1.9 2.8-.3z" fill="#2a2230"/>`;
    }
    if (i === 0) svg += '<circle cx="20" cy="20" r="4" fill="#2a2230"/>';
    $('rankIco').innerHTML = svg + '</svg>';
    const k = next ? (kills - from) / (next[0] - from) : 1;
    $<HTMLElement>('rankFill').style.width = `${Math.round(Math.min(1, k) * 100)}%`;
    $('rankNext').textContent = next ? `${next[1]} через ${next[0] - kills} убийств` : 'Высшее звание';
    $('rank').title = $('rankNext').textContent!;
  }
  private rankShown = false;
  private chosenMap: string | null = null;

  /** Сводка бойца с текущим снаряжением: здоровье, защита, скорость, точность, урон. */
  private renderSummary(): void {
    if (!this.loadout) return;
    const w = CONFIG.WEAPONS[this.loadout.weapon], g = this.loadout.gear;
    const hp = g.includes('medkit') ? 130 : CONFIG.BASE_HP;
    const armor = g.includes('helmet') ? 25 : 0;
    const speed = Math.round(w.speedMul * (g.includes('boots') ? 1.2 : 1) * 100);
    const spread = w.spread * (g.includes('stabilizer') ? 0.5 : 1);
    const acc = Math.round((1 - Math.min(1, spread / 0.3)) * 100);
    const dps = Math.round((w.dmg * w.pellets) / w.delay);
    const items: [string, string, number, boolean][] = [
      ['Здоровье', String(hp), hp / 130, hp > CONFIG.BASE_HP],
      ['Защита', armor ? `−${armor}%` : '0', armor / 25, armor > 0],
      ['Скорость', `${speed}%`, speed / 120, speed > 100],
      ['Точность', `${acc}%`, acc / 100, g.includes('stabilizer')],
      ['Урон/с', String(dps), Math.min(1, dps / 200), false],
    ];
    $('summary').innerHTML = items.map(([l, v, k, up]) =>
      `<div class="sum${up ? ' up' : ''}"><small>${l}</small><b>${v}</b><i style="--v:${Math.round(Math.min(1, k) * 100)}%"></i></div>`).join('');
  }

  private renderShop(animate: boolean): void {
    if (!this.profile || !this.loadout) return;
    const money = this.profile.money;
    // «с чем идёшь в бой»: оружие + снаряжение маленькими иконками
    const kit = $('kit');
    const kitKey = this.loadout.weapon + '|' + this.loadout.gear.join(',');
    if (kit.dataset.k !== kitKey) {
      kit.dataset.k = kitKey;
      kit.innerHTML = `<span class="kw">${WEAPON_ICONS[this.loadout.weapon]}</span>` + this.loadout.gear.map((g) => `<span class="kg">${GEAR_ICONS[g]}</span>`).join('');
      pop(kit, 1.08);
    }
    this.renderSummary();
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
          <span class="icon-wrap">${WEAPON_ICONS[id]}</span><b>${w.name}</b><span class="price">${w.price ? w.price + ' ₵' : 'Бесплатно'}</span>
          <span class="meter">Урон/с<i style="--v:${Math.round((dps / maxDps) * 100)}%"></i></span>
          <span class="meter">Точность<i style="--v:${Math.round(acc * 100)}%"></i></span>
          <span class="meter">Дальность<i style="--v:${Math.round(range * 100)}%"></i></span>
          <span class="meter">Скорость<i style="--v:${Math.round(w.speedMul * 90)}%"></i></span></button>`;
      }
    } else {
      for (const [id, g] of Object.entries(CONFIG.GEAR) as [GearId, typeof CONFIG.GEAR[GearId]][]) {
        const owned = this.loadout.gear.includes(id);
        html += `<button class="card ${owned ? 'owned' : ''} ${!owned && g.price > money ? 'poor' : ''}" data-item="${id}">
          <span class="icon-wrap">${GEAR_ICONS[id]}</span><b>${g.name}</b><span class="price">${g.price} ₵</span><span class="desc">${g.desc}</span></button>`;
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
    const FC: Record<string, string> = { sand: '#d9b26f', darksand: '#b8915a', stone: '#9d9886', concrete: '#8e8f86', tiles: '#a88f74', asphalt: '#4e5258', metal: '#6b737a',
      grass: '#5f8f3e', mud: '#7a5a3a', snow: '#eef3fa', ice: '#bfe0f5', regolith: '#9a9a9e', marsdust: '#c8673f', office: '#cfcac0', carpet: '#5a6478' };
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
    // последние 10 секунд: каждая секунда — «удар» таймера и щелчок
    if (left !== this.lastLeft) {
      if (st.phase === 'play' && left <= 10 && left > 0 && this.lastLeft !== -1) { pop(t, 1.25); audio.tick(left <= 3); }
      this.lastLeft = left;
    }
    // счёт команд
    const ts = $('teamScore');
    ts.classList.toggle('teams', !!st.teams);
    if (st.teams) {
      if ($('tsT').textContent !== String(st.teams.t)) { $('tsT').textContent = String(st.teams.t); pop($('tsT'), 1.3); }
      if ($('tsCT').textContent !== String(st.teams.ct)) { $('tsCT').textContent = String(st.teams.ct); pop($('tsCT'), 1.3); }
      ts.classList.toggle('me-t', me?.tm === 't'); ts.classList.toggle('me-ct', me?.tm === 'ct');
    }
    if (me) {
      $('hudK').textContent = String(me.k); $('hudD').textContent = String(me.d);
      if (me.hp !== this.lastHp) {
        this.lastHp = me.hp;
        const k = Math.max(0, me.hp / me.mhp) * 100;
        $('hpFill').style.width = `${k}%`; $('hpGhost').style.width = `${k}%`;
        $('hpText').textContent = String(me.hp);
        $('hpText').parentElement!.classList.toggle('low', k < 30);
      }
      // броня: каска даёт защиту (урон −25%) — показываем как 100
      const armor = me.g.includes('helmet') ? 100 : 0;
      if ($('armorText').textContent !== String(armor)) { $('armorText').textContent = String(armor); $('armorFill').style.width = `${armor}%`; $('armorBox').classList.toggle('none', !armor); }
      // патроны
      const W = CONFIG.WEAPONS[me.w];
      if (W) {
        const an = String(me.am ?? 0), ar = String(me.rv ?? 0);
        if ($('ammoNow').textContent !== an) { $('ammoNow').textContent = an; }
        if ($('ammoRes').textContent !== ar) $('ammoRes').textContent = ar;
        const box = $('ammoBox');
        box.classList.toggle('low', (me.am ?? 0) <= Math.ceil(W.mag * 0.25));
        box.classList.toggle('empty', (me.am ?? 0) === 0 && (me.rv ?? 0) === 0);
        box.classList.toggle('reloading', (me.rl ?? 0) > 0);
        $('ammoRl').style.transform = `scaleX(${me.rl ?? 0})`;
        if ($('ammoIcon').dataset.w !== me.w) { $('ammoIcon').dataset.w = me.w; $('ammoIcon').innerHTML = WEAPON_ICONS[me.w]; }
        ($('reloadBtn') as HTMLButtonElement).hidden = !me.alive || (me.rl ?? 0) > 0 || (me.am ?? 0) >= W.mag || (me.rv ?? 0) <= 0;
      }
      const wi = $('weaponIcon');
      if (wi.dataset.w !== me.w) {
        const first = !wi.dataset.w;
        wi.dataset.w = me.w; wi.innerHTML = WEAPON_ICONS[me.w]; $('weaponName').textContent = CONFIG.WEAPONS[me.w].name;
        if (!first && !reduced()) {
          wi.animate([{ transform: 'translateX(-24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: DUR.slow, easing: EASE.spring });
          pop(wi.parentElement, 1.1);
        }
      }
    }
    const key = st.feed.join('|');
    if (key !== this.feedKey) {
      this.feedKey = key;
      $('feed').innerHTML = st.feed.map((f) => `<li>${f.replace(/[<>&]/g, '')}</li>`).join('');
    }
  }

  /**
   * HUD «Бомбы»: плашка под счётом (у кого бомба / где заложена) и кнопка закладки/разминирования.
   * act — что игрок может сделать сейчас; prog — сколько уже сделано (0..1).
   */
  bombHud(text: string | null, urgent: boolean, act: 'plant' | 'defuse' | null, prog: number): void {
    const chip = $('bombChip');
    chip.hidden = !text;
    if (text && chip.textContent !== text) { chip.textContent = text; pop(chip, 1.1); }
    chip.classList.toggle('urgent', urgent);
    const b = $('actBtn') as HTMLButtonElement;
    const show = !!act;
    if (b.hidden === show) { b.hidden = !show; if (show) pop(b, 1.15); }
    if (act) {
      $('actText').textContent = act === 'plant' ? 'Заложить бомбу' : 'Разминировать';
      b.classList.toggle('defuse', act === 'defuse');
      $('actFill').style.transform = `scaleX(${Math.min(1, prog)})`;
    }
  }
  /** кнопку закладки держат пальцем (или F на клавиатуре) */
  actHeld = false;
  /** нажата кнопка перезарядки (сбрасывает игра, отправив на сервер) */
  reloadReq = false;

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
  drawMinimap(map: MapDef, me: { x: number; y: number } | null, poly: [number, number][], players: NetPlayer[], boxes: { x: number; y: number }[], myId: string, visible: (p: NetPlayer) => boolean, extra?: { sites?: Record<string, number[]> | null; bomb?: { x: number; y: number } | null }): void {
    const c = this.minimap, g = this.mm, dpr = Math.min(2, devicePixelRatio);
    const W = c.clientWidth * dpr, H = c.clientHeight * dpr;
    if (!W || !H) return;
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
    // точки закладки A/B и бомба
    if (extra?.sites) {
      g.font = `700 ${11 * dpr}px Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const [k, r] of Object.entries(extra.sites)) {
        g.fillStyle = 'rgba(229,72,59,.18)'; g.fillRect(ox + r[0] * s, oy + r[1] * s, r[2] * s, r[3] * s);
        g.fillStyle = '#ffcf70'; g.fillText(k, ox + (r[0] + r[2] / 2) * s, oy + (r[1] + r[3] / 2) * s);
      }
    }
    if (extra?.bomb) {
      const on = Math.floor(performance.now() / 300) % 2 === 0;
      g.fillStyle = on ? '#ff3b30' : '#ffb000';
      g.beginPath(); g.arc(ox + extra.bomb.x * s, oy + extra.bomb.y * s, 3.5 * dpr, 0, Math.PI * 2); g.fill();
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
    if (input.scheme === 'tps') {
      // схема «шутер»: джойстик закреплён в углу, кнопки огня видны всегда
      const L = input.layout();
      if (!input.sticks.move) {
        g.lineWidth = 2; g.fillStyle = 'rgba(20,20,35,.22)'; g.strokeStyle = 'rgba(255,255,255,.28)';
        g.beginPath(); g.arc(L.base.x, L.base.y, STICK_R, 0, Math.PI * 2); g.fill(); g.stroke();
        g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.arc(L.base.x, L.base.y, 22, 0, Math.PI * 2); g.fill();
      }
      draw(input.sticks.move, 'rgba(255,255,255,.75)', false);
      const btn = (b: { x: number; y: number; r: number }): void => {
        const on = input.fireHeld;
        g.fillStyle = on ? 'rgba(229,72,59,.75)' : 'rgba(20,20,35,.35)';
        g.strokeStyle = on ? 'rgba(255,200,180,.95)' : 'rgba(255,255,255,.55)'; g.lineWidth = 2.5;
        g.beginPath(); g.arc(b.x, b.y, b.r, 0, Math.PI * 2); g.fill(); g.stroke();
        // значок пули
        const s = b.r / 46;
        g.fillStyle = on ? '#fff' : 'rgba(255,255,255,.85)';
        g.beginPath(); g.moveTo(b.x, b.y - 20 * s); g.quadraticCurveTo(b.x + 8 * s, b.y - 10 * s, b.x + 7 * s, b.y + 2 * s);
        g.lineTo(b.x + 7 * s, b.y + 16 * s); g.lineTo(b.x - 7 * s, b.y + 16 * s); g.lineTo(b.x - 7 * s, b.y + 2 * s);
        g.quadraticCurveTo(b.x - 8 * s, b.y - 10 * s, b.x, b.y - 20 * s); g.fill();
      };
      btn(L.fireR); btn(L.fireL);
      // перекрестие в центре экрана: туда летят пули
      const cx = innerWidth / 2, cy = innerHeight * 0.42;
      g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 2;
      g.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(cx + dx * 6, cy + dy * 6); g.lineTo(cx + dx * 14, cy + dy * 14); }
      g.stroke();
      return;
    }
    draw(input.sticks.move, 'rgba(255,255,255,.7)', false);
    draw(input.sticks.aim, 'rgba(242,163,58,.85)', false);
  }

  // ===== Награды и события боя =====

  /** Запомнить деньги на старте боя — в итогах покажем, сколько заработано. */
  markMatchStart(): void { if (this.profile) this.moneyAtStart = this.profile.money; }

  private updateEarned(): void {
    if (!this.profile || this.moneyAtStart < 0 || !$('results').classList.contains('show')) return;
    const d = Math.max(0, this.profile.money - this.moneyAtStart);
    countTo($('resMoney'), d, 1200, '+');
    pop($('resEarned'), 1.06);
  }

  /** Монетка подобрана: монеты летят из точки на экране к счётчику, над ним «+N». */
  coinPickup(x: number, y: number): void {
    const target = $('hudMoney');
    void flyCoins({ x, y }, target, 4).then(() => {
      pop(target.parentElement, 1.15);
      const r = target.getBoundingClientRect();
      floatText(`+${CONFIG.REWARD.coin}`, r.left + r.width / 2, r.bottom + 14);
    });
  }

  /** Фраг и серии убийств. */
  kill(streak: number): void {
    const titles = ['ФРАГ', 'ДВОЙНОЕ УБИЙСТВО', 'ТРОЙНОЕ УБИЙСТВО', 'НЕУДЕРЖИМ'];
    const title = titles[Math.min(streak, titles.length) - 1];
    this.banner(title, `+${CONFIG.REWARD.kill} ₵`, streak > 1 ? 'streak' : 'kill');
    const r = $('hudMoney').getBoundingClientRect();
    floatText(`+${CONFIG.REWARD.kill}`, r.left + r.width / 2, r.bottom + 16, 'kill');
    pop($('hudK'), 1.5);
  }

  /** Крупный баннер события: появляется с «ударом», держится, растворяется. */
  banner(title: string, sub: string, kind: 'kill' | 'streak' | 'info' = 'info', ms = 1500): void {
    const b = $('banner');
    b.className = `banner ${kind}`;
    $('bannerTitle').textContent = title; $('bannerSub').textContent = sub;
    this.bannerAnim?.cancel();
    if (reduced()) {
      this.bannerAnim = b.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: ms });
      return;
    }
    this.bannerAnim = b.animate([
      { opacity: 0, transform: 'translateX(-50%) scale(1.6)' },
      { opacity: 1, transform: 'translateX(-50%) scale(.95)', offset: 0.12 },
      { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.2 },
      { opacity: 1, transform: 'translateX(-50%) scale(1.02)', offset: 0.8 },
      { opacity: 0, transform: 'translateX(-50%) scale(1.04) translateY(-10px)' },
    ], { duration: ms, easing: 'ease-out' });
    for (const l of b.querySelectorAll('.line')) l.animate([{ transform: `${l.classList.contains('r') ? 'scaleX(-1)' : ''} scaleX(0)` }, { transform: `${l.classList.contains('r') ? 'scaleX(-1)' : ''} scaleX(1)` }], { duration: 400, delay: 120, easing: EASE.out, fill: 'backwards' });
  }

  /** Получен урон: красные края экрана и встряска полоски здоровья. */
  damage(): void {
    $('dmgEdge').animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
    const hp = $('hpFill').closest('.hp');
    shake(hp, 5);
    hp?.classList.add('hurt');
    setTimeout(() => hp?.classList.remove('hurt'), 300);
  }

  /** Кольцо обратного отсчёта до возрождения. ms = 0 — спрятать. */
  respawn(ms: number): void {
    const box = $('respawn');
    if (ms === 0) { box.classList.remove('on'); return; }
    box.classList.add('on');
    box.classList.toggle('wait', ms < 0);
    $('respawnTxt').textContent = ms < 0 ? 'ЖДИ СЛЕДУЮЩИЙ РАУНД' : 'ВЫ ПОГИБЛИ';
    if (ms < 0) { $('respawnN').textContent = '☠'; ($('respawnProg') as unknown as SVGCircleElement).style.strokeDashoffset = '0'; return; }
    const total = CONFIG.RESPAWN_SECONDS * 1000;
    const k = Math.min(1, Math.max(0, 1 - ms / total));
    ($('respawnProg') as unknown as SVGCircleElement).style.strokeDashoffset = String(276.5 * (1 - k));
    const n = String(Math.ceil(ms / 1000));
    const el = $('respawnN');
    if (el.textContent !== n) { el.textContent = n; pop(el, 1.3); }
  }

  // ===== Итоги =====
  results(m: MatchInfo, myName: string): void {
    if (!m.results) return;
    const rows = m.results.map((r, i) => `<tr class="${!r.bot && r.name === myName ? 'me' : ''}" style="animation-delay:${200 + i * 70}ms">
      <td><span class="place p${i + 1}">${i + 1}</span></td><td><span class="dot" style="background:${r.color}"></span>${r.team ? `<small class="tag-team ${r.team}">${r.team === 't' ? 'Т' : 'КТ'}</small> ` : ''}${r.name.replace(/[<>&]/g, '')}${r.bot ? ' <small class="tag-bot">бот</small>' : ''}</td><td>${r.kills}</td><td>${r.deaths}</td></tr>`).join('');
    $('resTable').innerHTML = `<tr><th>#</th><th>Игрок</th><th>Убийств</th><th>Смертей</th></tr>${rows}`;
    const idx = m.results.findIndex((r) => !r.bot && r.name === myName);
    const mine = idx >= 0 ? m.results[idx] : null;
    const myTeam = mine?.team ?? null;
    const team = (m.modeId === 'team' || m.modeId === 'bomb') && m.winTeam;
    const iWon = team ? (!!myTeam && m.winTeam === myTeam) : idx === 0;
    const sheet = $('results').querySelector('.sheet')!;
    sheet.classList.toggle('win', iWon);
    sheet.classList.toggle('lose', !!mine && !iWon);
    // эмблема: лавровый венок со звездой (победа), шеврон с местом (остальные)
    $('resEmblem').innerHTML = iWon
      ? `<svg viewBox="0 0 64 64"><path d="M32 6l7 14 15 2-11 10 3 15-14-7-14 7 3-15-11-10 15-2z" fill="#ffc845" stroke="#7a4a00" stroke-width="2"/><path d="M10 36c2 12 10 20 22 22M54 36c-2 12-10 20-22 22" stroke="#f2a33a" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`
      : `<svg viewBox="0 0 64 64"><path d="M8 12h48v28L32 58 8 40z" fill="#3a2e4f" stroke="#8e8f86" stroke-width="2"/><text x="32" y="38" text-anchor="middle" font-family="Russo One" font-size="22" fill="#f4ead8">${mine ? idx + 1 : '–'}</text></svg>`;
    const tn = (t: string | null | undefined): string => (t === 't' ? 'Т' : t === 'ct' ? 'КТ' : '');
    $('resTitle').textContent = team
      ? (m.winTeam === 'draw' ? 'НИЧЬЯ' : iWon ? 'ПОБЕДА КОМАНДЫ' : mine ? 'ПОРАЖЕНИЕ' : `ПОБЕДИЛИ ${tn(m.winTeam)}`)
      : iWon ? 'ПОБЕДА' : mine ? `${idx + 1} МЕСТО` : 'ИТОГИ МАТЧА';
    $('resSub').textContent = team
      ? `${m.modeId === 'bomb' ? 'Раунды: ' : ''}Т ${m.teams.t} : ${m.teams.ct} КТ${myTeam ? ` · ты за ${tn(myTeam)}` : ''}${iWon ? ` · +${CONFIG.REWARD.win} ₵ за победу` : ''}`
      : iWon ? `Лучший из ${m.results.length} бойцов · +${CONFIG.REWARD.win} ₵ за победу`
      : mine ? `из ${m.results.length} бойцов · отставание от лидера: ${m.results[0].kills - mine.kills} фраг.` : 'Ты не участвовал в этом матче';
    $('resStats').innerHTML = mine
      ? [['Убийств', mine.kills], ['Смертей', mine.deaths], ['У/С', (mine.kills / Math.max(1, mine.deaths)).toFixed(1)]].map(([l, v]) => `<div><b>${v}</b><small>${l}</small></div>`).join('')
      : '';
    $('resStats').style.display = mine ? '' : 'none';
    $('resEarned').style.display = mine ? '' : 'none';
    $('resNext').textContent = MAPS[m.nextMap] ? `Следующая карта: ${MAPS[m.nextMap].name}` : '';
    $('results').classList.add('show');
    if (!reduced()) $('resEmblem').animate([{ transform: 'scale(0) rotate(-30deg)', opacity: 0 }, { transform: 'scale(1.15) rotate(6deg)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }], { duration: 700, easing: EASE.out, delay: 150, fill: 'backwards' });
    audio.matchEnd(iWon);
    const earned = $('resMoney');
    earned.dataset.v = '0'; earned.textContent = '+0';
    this.updateEarned();
    if (iWon) setTimeout(() => sparkle($('resEmblem'), 18), 600);
  }
}

export { QUALITY };
