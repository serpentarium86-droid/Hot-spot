import type { WeaponId } from '../engine/types';

/**
 * Звук целиком синтезируется в WebAudio — без файлов, поэтому игра остаётся лёгкой.
 *
 * Граф:  источники → [PannerNode HRTF] → sfxBus ─┬→ master → compressor → выход
 *                                                └→ reverbSend → Convolver (импульс на карту) ┘
 *        фоновые звуки (ветер, птицы, вода, гул станков, треск огня) → ambBus → master
 *
 * Слушатель стоит в точке фокуса камеры и «смотрит» на север карты (−Z),
 * поэтому звук справа на экране звучит справа в наушниках.
 */

type V3 = { x: number; y: number; z: number };

interface Burst { dur: number; freq: number; gain: number; q?: number; type?: BiquadFilterType }

const GUNS: Record<WeaponId, Burst[]> = {
  pistol: [{ dur: 0.12, freq: 1700, gain: 0.8 }, { dur: 0.06, freq: 500, gain: 0.4, type: 'lowpass' }],
  smg: [{ dur: 0.07, freq: 2300, gain: 0.6 }, { dur: 0.05, freq: 600, gain: 0.3, type: 'lowpass' }],
  shotgun: [{ dur: 0.35, freq: 700, gain: 1, q: 0.5 }, { dur: 0.25, freq: 260, gain: 0.9, type: 'lowpass' }],
  rifle: [{ dur: 0.14, freq: 1300, gain: 0.9 }, { dur: 0.12, freq: 380, gain: 0.6, type: 'lowpass' }],
  sniper: [{ dur: 0.6, freq: 900, gain: 1, q: 0.4 }, { dur: 0.45, freq: 220, gain: 1, type: 'lowpass' }],
};

/** Параметры зала для каждой карты: длина хвоста и доля эха. */
const ROOMS: Record<string, { decay: number; wet: number; damp: number }> = {
  sklad: { decay: 1.2, wet: 0.22, damp: 3000 },
  oasis: { decay: 0.7, wet: 0.12, damp: 5000 },
  zavod: { decay: 2.4, wet: 0.35, damp: 2200 },
  ballast: { decay: 0.9, wet: 0.15, damp: 4500 },
  ballast2: { decay: 1.0, wet: 0.18, damp: 4000 },
  asphalt: { decay: 1.4, wet: 0.24, damp: 3200 },
  gen_jungle: { decay: 0.8, wet: 0.14, damp: 3500 },
  gen_desert: { decay: 0.6, wet: 0.1, damp: 5000 },
  gen_arctic: { decay: 1.2, wet: 0.16, damp: 6000 },
  gen_moon: { decay: 0.3, wet: 0.05, damp: 1800 },   // почти без эха — звук глухой, как через шлем
  gen_mars: { decay: 0.7, wet: 0.12, damp: 2500 },
  gen_building: { decay: 1.8, wet: 0.32, damp: 3000 },
};

export class GameAudio {
  private ac: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private ambBus!: GainNode;
  private uiBus!: GainNode;
  private reverb!: ConvolverNode;
  private reverbSend!: GainNode;
  private noise!: AudioBuffer;
  private ambNodes: AudioNode[] = [];
  private ambTimers: number[] = [];
  private mapId = '';
  private sources: { node: PannerNode; gain: GainNode; pos: V3; kind: 'fire' | 'water' | 'machine' }[] = [];
  private lastHover = 0;

  volume = Number(localStorage.getItem('volume') ?? 70) / 100;
  ambience = Number(localStorage.getItem('ambience') ?? 60) / 100;

  /** Свёрнутая вкладка или звонок: весь звук на паузу, чтобы стрельба не шла в динамик и микрофон. */
  private hidden = false;
  setHidden(h: boolean): void {
    this.hidden = h;
    if (!this.ac) return;
    if (h) void this.ac.suspend(); else void this.ac.resume();
  }

  /** Браузеры разрешают звук только после жеста пользователя. */
  unlock(): void {
    if (!this.ac) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ac = new AC();
      this.ac = ac;
      this.noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      comp.connect(ac.destination);
      this.master = ac.createGain(); this.master.connect(comp);
      this.sfxBus = ac.createGain(); this.sfxBus.connect(this.master);
      this.uiBus = ac.createGain(); this.uiBus.connect(this.master);
      this.ambBus = ac.createGain(); this.ambBus.connect(this.master);
      this.reverb = ac.createConvolver();
      this.reverbSend = ac.createGain();
      this.sfxBus.connect(this.reverbSend); this.reverbSend.connect(this.reverb); this.reverb.connect(this.master);
      this.setVolume(this.volume); this.setAmbience(this.ambience);
      if (this.mapId) { const m = this.mapId; this.mapId = ''; this.setMap(m, []); }
    }
    if (this.ac.state === 'suspended' && !this.hidden) void this.ac.resume();
  }

  setVolume(v: number): void {
    this.volume = v; localStorage.setItem('volume', String(Math.round(v * 100)));
    if (this.ac) this.master.gain.setTargetAtTime(v, this.ac.currentTime, 0.05);
  }
  setAmbience(v: number): void {
    this.ambience = v; localStorage.setItem('ambience', String(Math.round(v * 100)));
    if (this.ac) this.ambBus.gain.setTargetAtTime(v * 0.6, this.ac.currentTime, 0.1);
  }

  /** Слушатель — в точке камеры над игроком. Координаты — метры. */
  setListener(p: V3): void {
    if (!this.ac) return;
    const L = this.ac.listener, t = this.ac.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(p.x, t, 0.03); L.positionY.setTargetAtTime(6, t, 0.03); L.positionZ.setTargetAtTime(p.z, t, 0.03);
      L.forwardX.value = 0; L.forwardY.value = -0.4; L.forwardZ.value = -1;
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else {
      L.setPosition(p.x, 6, p.z); L.setOrientation(0, -0.4, -1, 0, 1, 0);
    }
    // приглушаем далёкие фоновые источники, ближние — громче (кроме того, что делает сам панорамер)
    for (const s of this.sources) {
      const d = Math.hypot(s.pos.x - p.x, s.pos.z - p.z);
      s.gain.gain.setTargetAtTime(d < 40 ? 1 : 0, t, 0.3);
    }
  }

  // ===== Базовые «кирпичики» =====

  private panner(p: V3, refDist = 4): PannerNode {
    const ac = this.ac!;
    const pn = ac.createPanner();
    pn.panningModel = 'HRTF'; pn.distanceModel = 'inverse';
    pn.refDistance = refDist; pn.maxDistance = 80; pn.rolloffFactor = 1.3;
    if (pn.positionX) { pn.positionX.value = p.x; pn.positionY.value = p.y; pn.positionZ.value = p.z; }
    else pn.setPosition(p.x, p.y, p.z);
    return pn;
  }

  /** Выход для одного звука: в пространстве (pos задан) или «в голове» (интерфейс, свои звуки). */
  private out(gain: number, pos?: V3, bus: GainNode = this.sfxBus): GainNode {
    const ac = this.ac!;
    const g = ac.createGain(); g.gain.value = gain;
    if (pos) { const pn = this.panner(pos); g.connect(pn); pn.connect(bus); }
    else g.connect(bus);
    return g;
  }

  private burst(o: AudioNode, b: Burst, delay = 0): void {
    const ac = this.ac!;
    const src = ac.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2; // небольшой разброс — выстрелы не звучат одинаково
    const f = ac.createBiquadFilter(); f.type = b.type ?? 'bandpass'; f.frequency.value = b.freq; f.Q.value = b.q ?? 0.8;
    const e = ac.createGain(); const t = ac.currentTime + delay;
    e.gain.setValueAtTime(b.gain, t); e.gain.exponentialRampToValueAtTime(0.001, t + b.dur);
    src.connect(f); f.connect(e); e.connect(o);
    src.start(t, Math.random()); src.stop(t + b.dur + 0.02);
  }

  private tone(o: AudioNode, f1: number, dur: number, gain: number, type: OscillatorType = 'sine', f2?: number, delay = 0): void {
    const ac = this.ac!;
    const osc = ac.createOscillator(); osc.type = type;
    const e = ac.createGain(); const t = ac.currentTime + delay;
    osc.frequency.setValueAtTime(f1, t); if (f2) osc.frequency.exponentialRampToValueAtTime(f2, t + dur);
    e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    e.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(e); e.connect(o); osc.start(t); osc.stop(t + dur + 0.02);
  }

  // ===== Игровые звуки =====

  shot(w: WeaponId, pos: V3 | undefined, mine: boolean): void {
    if (!this.ac) return;
    const o = this.out(mine ? 0.42 : 0.5, mine ? undefined : pos);
    for (const b of GUNS[w]) this.burst(o, b);
    // механика затвора — только свой выстрел, тихо
    if (mine) this.tone(this.out(0.08), 2400, 0.03, 0.5, 'square', 1800, 0.05);
  }
  hit(pos: V3, onMe: boolean): void {
    if (!this.ac) return;
    this.tone(this.out(0.45, pos), 220, 0.12, 0.8, 'triangle', 70);
    if (onMe) this.burst(this.out(0.6), { dur: 0.18, freq: 280, gain: 0.8, type: 'lowpass' });
  }
  hitMarker(): void { if (this.ac) this.tone(this.out(0.18, undefined, this.uiBus), 1900, 0.05, 0.5, 'square'); }
  death(pos: V3): void { if (this.ac) this.tone(this.out(0.4, pos), 300, 0.5, 0.6, 'sawtooth', 50); }
  ricochet(pos: V3): void { if (this.ac) this.tone(this.out(0.14, pos), 3200 + Math.random() * 800, 0.14, 0.5, 'sine', 1300); }
  coin(): void {
    if (!this.ac) return;
    const o = this.out(0.22, undefined, this.uiBus);
    this.tone(o, 988, 0.08, 0.6, 'square'); this.tone(o, 1319, 0.22, 0.6, 'square', undefined, 0.07);
  }
  pickup(): void {
    if (!this.ac) return;
    const o = this.out(0.28, undefined, this.uiBus);
    [523, 659, 784, 1047].forEach((f, i) => this.tone(o, f, 0.14, 0.5, 'triangle', undefined, i * 0.06));
  }
  kill(): void {
    if (!this.ac) return;
    const o = this.out(0.32, undefined, this.uiBus);
    this.tone(o, 880, 0.1, 0.6); this.tone(o, 1760, 0.28, 0.5, 'sine', undefined, 0.08);
  }
  footstep(pos: V3, mine: boolean, surface: 'sand' | 'hard'): void {
    if (!this.ac) return;
    // шаг = глухой удар каблука + шорох (песок) или щелчок (бетон, плитка); чуть разный каждый раз
    const o = this.out(mine ? 0.2 : 0.3, mine ? undefined : pos);
    const v = 0.85 + Math.random() * 0.3;
    this.tone(o, 90 * v, 0.07, 0.5, 'sine', 55);
    this.burst(o, surface === 'sand'
      ? { dur: 0.12, freq: 700 * v, gain: 0.7, q: 0.5 }
      : { dur: 0.06, freq: 2000 * v, gain: 0.8, q: 1.8 });
  }
  respawn(): void {
    if (!this.ac) return;
    const o = this.out(0.25, undefined, this.uiBus);
    this.tone(o, 220, 0.5, 0.4, 'sine', 880); this.burst(o, { dur: 0.4, freq: 3000, gain: 0.3, type: 'highpass' });
  }

  /** Щелчок последних секунд матча; три последние — выше и громче. */
  tick(urgent: boolean): void {
    if (!this.ac) return;
    this.tone(this.out(urgent ? 0.2 : 0.12, undefined, this.uiBus), urgent ? 1320 : 880, 0.07, 0.6, 'square');
  }
  /** перезарядка: щелчок магазина, затем затвор */
  reload(pos: V3, mine: boolean): void {
    if (!this.ac) return;
    const o = this.out(mine ? 0.3 : 0.35, mine ? undefined : pos);
    this.burst(o, { freq: 2200, q: 2, gain: 0.5, dur: 0.05 }, 0.15);
    this.burst(o, { freq: 1400, q: 1.5, gain: 0.6, dur: 0.07 }, 0.75);
    this.burst(o, { freq: 3000, q: 2.5, gain: 0.5, dur: 0.05 }, 1.05);
    this.burst(o, { freq: 1800, q: 2, gain: 0.6, dur: 0.06 }, 1.15);
  }

  // ===== «Бомба» =====
  /** писк заложенной бомбы (слышно и издалека) */
  bombBeep(pos: V3): void { if (this.ac) this.tone(this.out(0.3, pos), 2100, 0.09, 0.7, 'square'); }
  /** щелчки клавиатуры при закладке/разминировании */
  bombKey(pos: V3): void { if (this.ac) this.tone(this.out(0.12, pos), 1500 + Math.random() * 500, 0.04, 0.5, 'square'); }
  bombPlanted(): void {
    if (!this.ac) return;
    const o = this.out(0.35, undefined, this.uiBus);
    [660, 660, 990].forEach((f, i) => this.tone(o, f, 0.12, 0.6, 'square', undefined, i * 0.14));
  }
  bombDefused(): void {
    if (!this.ac) return;
    const o = this.out(0.3, undefined, this.uiBus);
    [990, 784, 523].forEach((f, i) => this.tone(o, f, 0.18, 0.5, 'triangle', undefined, i * 0.1));
  }
  /** взрыв: низкий шумовой удар + гул */
  explosion(pos: V3): void {
    if (!this.ac) return;
    const o = this.out(1.0, pos, this.sfxBus);
    this.burst(o, { freq: 120, q: 0.5, gain: 1.0, dur: 1.6, type: 'lowpass' });
    this.burst(o, { freq: 900, q: 0.6, gain: 0.6, dur: 0.5 });
    this.tone(o, 90, 1.4, 0.8, 'sawtooth', 30);
  }
  roundStart(): void {
    if (!this.ac) return;
    const o = this.out(0.25, undefined, this.uiBus);
    [392, 523].forEach((f, i) => this.tone(o, f, 0.2, 0.5, 'triangle', undefined, i * 0.12));
  }

  /** Серия убийств: восходящий аккорд, тем выше, чем длиннее серия. */
  streak(n: number): void {
    if (!this.ac) return;
    const o = this.out(0.3, undefined, this.uiBus);
    const base = 440 * Math.pow(2, Math.min(n, 5) / 12 * 2);
    [1, 1.25, 1.5, 2].forEach((m, i) => this.tone(o, base * m, 0.25, 0.5, 'triangle', undefined, i * 0.05));
  }

  // ===== Интерфейс =====

  hover(): void {
    if (!this.ac) return;
    const now = performance.now(); if (now - this.lastHover < 40) return; this.lastHover = now;
    this.tone(this.out(0.06, undefined, this.uiBus), 1400, 0.03, 0.5, 'sine');
  }
  click(): void { if (this.ac) this.tone(this.out(0.16, undefined, this.uiBus), 620, 0.06, 0.6, 'square', 520); }
  buy(): void {
    if (!this.ac) return;
    const o = this.out(0.2, undefined, this.uiBus);
    this.burst(o, { dur: 0.08, freq: 4000, gain: 0.4, type: 'highpass' });
    this.tone(o, 660, 0.08, 0.5, 'triangle'); this.tone(o, 990, 0.16, 0.5, 'triangle', undefined, 0.06);
  }
  error(): void { if (this.ac) this.tone(this.out(0.18, undefined, this.uiBus), 180, 0.2, 0.6, 'square', 140); }
  matchStart(): void {
    if (!this.ac) return;
    const o = this.out(0.25, undefined, this.uiBus);
    [392, 523, 659].forEach((f, i) => this.tone(o, f, 0.3, 0.5, 'triangle', undefined, i * 0.12));
  }
  matchEnd(win: boolean): void {
    if (!this.ac) return;
    const o = this.out(0.25, undefined, this.uiBus);
    const notes = win ? [523, 659, 784, 1047] : [440, 392, 349, 294];
    notes.forEach((f, i) => this.tone(o, f, 0.35, 0.5, 'triangle', undefined, i * 0.14));
  }

  // ===== Фон карты =====

  /**
   * Включить атмосферу карты: реверберация + фоновые петли + точечные источники.
   * @param spots источники в метрах (огонь, фонтаны, станки)
   */
  setMap(mapId: string, spots: { kind: 'fire' | 'water' | 'machine'; pos: V3 }[]): void {
    this.mapId = mapId;
    if (!this.ac) return;
    const ac = this.ac;
    for (const n of this.ambNodes) { try { (n as AudioScheduledSourceNode).stop?.(); } catch { /* уже остановлен */ } n.disconnect(); }
    for (const t of this.ambTimers) clearInterval(t);
    this.ambNodes = []; this.ambTimers = []; this.sources = [];

    const room = ROOMS[mapId] ?? ROOMS.sklad;
    this.reverb.buffer = this.impulse(room.decay, room.damp);
    this.reverbSend.gain.value = room.wet;

    // ветер: шум через медленно «плавающий» полосовой фильтр
    const wind = ac.createBufferSource(); wind.buffer = this.noise; wind.loop = true;
    const wf = ac.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 400; wf.Q.value = 0.7;
    const lfo = ac.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = ac.createGain(); lfoG.gain.value = 250;
    lfo.connect(lfoG); lfoG.connect(wf.frequency);
    const wg = ac.createGain(); wg.gain.value = mapId === 'oasis' ? 0.35 : 0.25;
    wind.connect(wf); wf.connect(wg); wg.connect(this.ambBus);
    wind.start(); lfo.start();
    this.ambNodes.push(wind, lfo, wg);

    if (mapId === 'oasis') {
      // птицы: короткие трели в случайные моменты, в случайной стороне
      this.ambTimers.push(window.setInterval(() => {
        if (Math.random() < 0.5) return;
        const pn = ac.createStereoPanner(); pn.pan.value = Math.random() * 2 - 1;
        const g = ac.createGain(); g.gain.value = 0.05; g.connect(pn); pn.connect(this.ambBus);
        const base = 2500 + Math.random() * 1500;
        for (let i = 0; i < 2 + Math.floor(Math.random() * 4); i++) this.tone(g, base, 0.07, 0.6, 'sine', base * 1.3, i * 0.09);
      }, 1400));
    }
    if (mapId === 'zavod') {
      // далёкие удары металла по цеху
      this.ambTimers.push(window.setInterval(() => {
        if (Math.random() < 0.6) return;
        const g = ac.createGain(); g.gain.value = 0.05; g.connect(this.ambBus); g.connect(this.reverbSend);
        this.tone(g, 140 + Math.random() * 60, 0.8, 0.6, 'triangle', 90);
        this.burst(g, { dur: 0.1, freq: 2500, gain: 0.5 });
      }, 2600));
    }

    // точечные источники: каждый — своя петля через HRTF-панорамер
    for (const s of spots.slice(0, 12)) {
      const pn = this.panner(s.pos, 2.5);
      const g = ac.createGain(); g.gain.value = 0;
      g.connect(pn); pn.connect(this.ambBus);
      if (s.kind === 'water') {
        const src = ac.createBufferSource(); src.buffer = this.noise; src.loop = true;
        const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.4;
        const lv = ac.createGain(); lv.gain.value = 0.35;
        src.connect(f); f.connect(lv); lv.connect(g); src.start(0, Math.random() * 2);
        this.ambNodes.push(src);
      } else if (s.kind === 'machine') {
        const o1 = ac.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 55;
        const o2 = ac.createOscillator(); o2.type = 'square'; o2.frequency.value = 110.7;
        const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 300;
        const lv = ac.createGain(); lv.gain.value = 0.12;
        o1.connect(f); o2.connect(f); f.connect(lv); lv.connect(g); o1.start(); o2.start();
        this.ambNodes.push(o1, o2);
      } else {
        // огонь: низкий шум + случайные щелчки
        const src = ac.createBufferSource(); src.buffer = this.noise; src.loop = true;
        const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
        const lv = ac.createGain(); lv.gain.value = 0.25;
        src.connect(f); f.connect(lv); lv.connect(g); src.start(0, Math.random() * 2);
        this.ambNodes.push(src);
        this.ambTimers.push(window.setInterval(() => {
          if (g.gain.value < 0.01) return;
          for (let i = 0; i < 3; i++) if (Math.random() < 0.5) this.burst(g, { dur: 0.02, freq: 3000 + Math.random() * 3000, gain: 0.4, q: 3 }, Math.random() * 0.2);
        }, 220));
      }
      this.ambNodes.push(g, pn);
      this.sources.push({ node: pn, gain: g, pos: s.pos, kind: s.kind });
    }
  }

  /** Синтетический импульсный отклик: экспоненциально затухающий шум с затемнением высоких. */
  private impulse(decay: number, damp: number): AudioBuffer {
    const ac = this.ac!;
    const len = Math.floor(ac.sampleRate * decay);
    const buf = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      const a = Math.exp((-2 * Math.PI * damp) / ac.sampleRate);
      for (let i = 0; i < len; i++) {
        const n = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
        lp = lp * a + n * (1 - a) + n * 0.15; // простой низкочастотный фильтр
        d[i] = lp;
      }
    }
    return buf;
  }
}

export const audio = new GameAudio();
