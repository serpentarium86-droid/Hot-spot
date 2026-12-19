/**
 * Управление.
 * Телефон: левая половина экрана — джойстик бега, правая — джойстик прицела
 *          (отклонение больше FIRE_THRESHOLD = огонь).
 * Компьютер: WASD/стрелки — бег, мышь — прицел, зажатая кнопка — огонь.
 */
export interface Stick { id: number; sx: number; sy: number; x: number; y: number }
export interface InputState { dx: number; dy: number; ax: number; ay: number; fire: boolean; aiming: boolean }

export const STICK_R = 64;
const FIRE_THRESHOLD = 0.35;

export class Input {
  readonly sticks: { move: Stick | null; aim: Stick | null } = { move: null, aim: null };
  readonly mouse = { x: 0, y: 0, down: false, used: false };
  private keys = new Set<string>();
  /** время последнего касания: некоторые телефоны после тапа шлют «мышиные» события, их игнорируем */
  private lastTouch = -1e9;
  enabled = false;
  /**
   * Как целится правый палец:
   *  'point' — оружие смотрит в точку под пальцем (по умолчанию), палец на экране = огонь;
   *  'stick' — виртуальный джойстик: направление от места первого касания.
   */
  aimMode: 'point' | 'stick' = 'point';

  constructor(private el: HTMLElement) {
    addEventListener('keydown', (e) => this.keys.add(e.key.toLowerCase()));
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') { this.lastTouch = performance.now(); this.mouse.used = false; this.mouse.down = false; }
      if (!this.enabled) return;
      if (e.pointerType === 'mouse') { if (this.isRealMouse()) { this.mouse.down = true; this.mouse.used = true; } return; }
      // левая половина — бег; правая — прицел. В режиме «точка» второй палец целится в любом месте экрана.
      let side: 'move' | 'aim' = e.clientX < innerWidth / 2 ? 'move' : 'aim';
      if (side === 'move' && this.sticks.move && this.aimMode === 'point') side = 'aim';
      if (!this.sticks[side]) this.sticks[side] = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY };
    });
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') { if (this.isRealMouse()) { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.used = true; } return; }
      for (const k of ['move', 'aim'] as const) {
        const s = this.sticks[k];
        if (s && s.id === e.pointerId) { s.x = e.clientX; s.y = e.clientY; }
      }
    });
    const release = (e: PointerEvent): void => {
      if (e.pointerType === 'mouse') { this.mouse.down = false; return; }
      for (const k of ['move', 'aim'] as const) if (this.sticks[k]?.id === e.pointerId) this.sticks[k] = null;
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
  reset(): void { this.sticks.move = null; this.sticks.aim = null; this.mouse.down = false; this.keys.clear(); }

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
  read(mouseAim: { x: number; y: number } | null, touchAim: { x: number; y: number } | null = null): InputState {
    let dx = 0, dy = 0, ax = 0, ay = 0, fire = false;
    const k = this.keys;
    if (k.has('arrowleft') || k.has('a') || k.has('ф')) dx -= 1;
    if (k.has('arrowright') || k.has('d') || k.has('в')) dx += 1;
    if (k.has('arrowup') || k.has('w') || k.has('ц')) dy -= 1;
    if (k.has('arrowdown') || k.has('s') || k.has('ы')) dy += 1;
    const mv = Input.stickVec(this.sticks.move);
    if (mv.len > 0) { dx = mv.x; dy = mv.y; }
    const am = Input.stickVec(this.sticks.aim);
    if (this.aimMode === 'point' && this.sticks.aim) {
      // точка под пальцем (направление в мире считает игра); пока палец на экране — стреляем
      if (touchAim) { ax = touchAim.x; ay = touchAim.y; fire = true; }
    } else if (am.len > 0) { ax = am.x; ay = am.y; fire = am.len > FIRE_THRESHOLD; }
    else if (this.mouse.used && mouseAim) { ax = mouseAim.x; ay = mouseAim.y; fire = this.mouse.down; }
    return { dx, dy, ax, ay, fire, aiming: Math.hypot(ax, ay) > 0.05 };
  }

  get firing(): boolean { return this.aimMode === 'point' ? !!this.sticks.aim : Input.stickVec(this.sticks.aim).len > FIRE_THRESHOLD; }
}
