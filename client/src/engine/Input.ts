/**
 * Управление.
 * Телефон: левая половина экрана — джойстик бега, правая — джойстик направления взгляда.
 *          Стреляет автоприцел (сервер), когда враг в конусе обзора и на прямой видимости.
 * Компьютер: WASD/стрелки — бег, мышь — прицел, зажатая кнопка — огонь.
 */
export interface Stick { id: number; sx: number; sy: number; x: number; y: number }
export interface InputState { dx: number; dy: number; ax: number; ay: number; fire: boolean; aiming: boolean }

export const STICK_R = 64;
export type Scheme = 'classic' | 'tps';
export interface Btn { x: number; y: number; r: number }

export class Input {
  readonly sticks: { move: Stick | null; aim: Stick | null } = { move: null, aim: null };
  readonly mouse = { x: 0, y: 0, down: false, used: false };
  private keys = new Set<string>();
  /** время последнего касания: некоторые телефоны после тапа шлют «мышиные» события, их игнорируем */
  private lastTouch = -1e9;
  enabled = false;
  /**
   * Схема управления:
   *  'classic' — два джойстика, правый задаёт направление взгляда, стреляет автоприцел;
   *  'tps' — как в мобильных шутерах от 3-го лица: фиксированный джойстик слева,
   *          свайп по правой половине поворачивает камеру, кнопки огня справа и слева.
   */
  scheme: Scheme = 'classic';
  /** пальцы, которые держат кнопку огня; палец на кнопке огня тоже может водить обзор */
  private fireTouches = new Set<number>();
  /** пальцы, водящие обзор: id → последний x */
  private lookTouches = new Map<number, number>();
  private lookAcc = 0;

  constructor(private el: HTMLElement) {
    addEventListener('keydown', (e) => this.keys.add(e.key.toLowerCase()));
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') { this.lastTouch = performance.now(); this.mouse.used = false; this.mouse.down = false; }
      if (!this.enabled) return;
      if (e.pointerType === 'mouse') { if (this.isRealMouse()) { this.mouse.down = true; this.mouse.used = true; } return; }
      if (this.scheme === 'tps') { this.tpsDown(e); return; }
      const side = e.clientX < innerWidth / 2 ? 'move' : 'aim';
      if (!this.sticks[side]) this.sticks[side] = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY };
    });
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') { if (this.isRealMouse()) { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.used = true; } return; }
      for (const k of ['move', 'aim'] as const) {
        const s = this.sticks[k];
        if (s && s.id === e.pointerId) { s.x = e.clientX; s.y = e.clientY; }
      }
      const lx = this.lookTouches.get(e.pointerId);
      if (lx !== undefined) { this.lookAcc += e.clientX - lx; this.lookTouches.set(e.pointerId, e.clientX); }
    });
    const release = (e: PointerEvent): void => {
      if (e.pointerType === 'mouse') { this.mouse.down = false; return; }
      for (const k of ['move', 'aim'] as const) if (this.sticks[k]?.id === e.pointerId) this.sticks[k] = null;
      this.fireTouches.delete(e.pointerId); this.lookTouches.delete(e.pointerId);
    };
    addEventListener('pointerup', release);
    addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Мышь считается настоящей, если последнее касание пальцем было давно (больше 1,5 с назад). */
  private isRealMouse(): boolean { return performance.now() - this.lastTouch > 1500; }
  /** Нажата ли клавиша (для поворота камеры Q/E в режиме «за спиной»). */
  key(k: string): boolean { return this.keys.has(k); }
  /** Сбросить ввод: при входе в бой и после смерти, чтобы ничего не «залипало». */
  reset(): void {
    this.sticks.move = null; this.sticks.aim = null; this.mouse.down = false; this.keys.clear();
    this.fireTouches.clear(); this.lookTouches.clear(); this.lookAcc = 0;
  }

  // ===== Схема «шутер от 3-го лица» =====
  /** Где стоят джойстик и кнопки (зависит от размера экрана). */
  layout(): { base: Btn; fireR: Btn; fireL: Btn } {
    const w = innerWidth, h = innerHeight, s = Math.min(1.2, Math.max(0.8, h / 420));
    return {
      base: { x: 120 * s + 10, y: h - 110 * s - 10, r: STICK_R },
      fireR: { x: w - 110 * s, y: h - 130 * s, r: 46 * s },
      fireL: { x: 70 * s + 10, y: h - 260 * s, r: 32 * s },
    };
  }
  private tpsDown(e: PointerEvent): void {
    const { base, fireR, fireL } = this.layout();
    const x = e.clientX, y = e.clientY;
    const inBtn = (b: Btn): boolean => Math.hypot(x - b.x, y - b.y) <= b.r * 1.25;
    if (inBtn(fireR) || inBtn(fireL)) {
      this.fireTouches.add(e.pointerId);
      this.lookTouches.set(e.pointerId, x);   // кнопку огня можно тянуть — так подправляют прицел на ходу
      return;
    }
    if (x < innerWidth * 0.45 && !this.sticks.move) {
      // джойстик закреплён в углу; если коснулся далеко от него — центр там, где палец (удобнее на больших экранах)
      const near = Math.hypot(x - base.x, y - base.y) < base.r * 2.2;
      this.sticks.move = near ? { id: e.pointerId, sx: base.x, sy: base.y, x, y } : { id: e.pointerId, sx: x, sy: y, x, y };
      return;
    }
    this.lookTouches.set(e.pointerId, x);
  }
  /** Сколько пикселей свайпа по горизонтали накопилось с прошлого кадра. */
  takeLook(): number { const d = this.lookAcc; this.lookAcc = 0; return d; }
  get fireHeld(): boolean { return this.fireTouches.size > 0; }

  /** Вектор джойстика, длина 0..1. */
  static stickVec(s: Stick | null): { x: number; y: number; len: number } {
    if (!s) return { x: 0, y: 0, len: 0 };
    const dx = s.x - s.sx, dy = s.y - s.sy, d = Math.hypot(dx, dy);
    if (d < 12) return { x: 0, y: 0, len: 0 };   // мёртвая зона: дрожание пальца не крутит прицел
    const k = Math.min(d, STICK_R) / d;
    return { x: (dx * k) / STICK_R, y: (dy * k) / STICK_R, len: Math.min(d, STICK_R) / STICK_R };
  }

  /**
   * Текущее состояние ввода.
   * @param mouseAim направление от игрока к курсору в координатах карты (считает игра через raycast)
   */
  read(mouseAim: { x: number; y: number } | null): InputState {
    let dx = 0, dy = 0, ax = 0, ay = 0, fire = false;
    const k = this.keys;
    if (k.has('arrowleft') || k.has('a') || k.has('ф')) dx -= 1;
    if (k.has('arrowright') || k.has('d') || k.has('в')) dx += 1;
    if (k.has('arrowup') || k.has('w') || k.has('ц')) dy -= 1;
    if (k.has('arrowdown') || k.has('s') || k.has('ы')) dy += 1;
    const mv = Input.stickVec(this.sticks.move);
    if (mv.len > 0) { dx = mv.x; dy = mv.y; }
    const am = Input.stickVec(this.sticks.aim);
    // правый джойстик задаёт только направление взгляда; стреляет автоприцел на сервере,
    // когда в конусе обзора появляется враг
    if (am.len > 0) { ax = am.x; ay = am.y; fire = false; }
    else if (this.mouse.used && mouseAim) { ax = mouseAim.x; ay = mouseAim.y; fire = this.mouse.down; }
    return { dx, dy, ax, ay, fire, aiming: Math.hypot(ax, ay) > 0.05 };
  }

  get firing(): boolean { return false; }
}
