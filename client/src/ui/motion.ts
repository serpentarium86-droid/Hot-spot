/**
 * Система движения интерфейса.
 *
 * Все анимации — только transform и opacity (их браузер считает на GPU, без перерасчёта вёрстки),
 * через Web Animations API: не нужно добавлять/снимать классы и ждать transitionend.
 * Учитывается системная настройка «уменьшить движение» и режим экономии (body.lowfx).
 */

export const DUR = { fast: 120, base: 240, slow: 450, reward: 900 } as const;
export const EASE = {
  out: 'cubic-bezier(.2, .8, .2, 1)',
  in: 'cubic-bezier(.5, 0, .75, 0)',
  spring: 'cubic-bezier(.34, 1.56, .64, 1)',
  inOut: 'cubic-bezier(.65, 0, .35, 1)',
} as const;

const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');
/** Пользователь попросил меньше анимаций — оставляем только короткие затухания. */
export const reduced = (): boolean => reduceQuery.matches;
/** Слабое устройство / низкое качество — меньше одновременных декоративных элементов. */
export const lowfx = (): boolean => document.body.classList.contains('lowfx');

function play(el: Element, frames: Keyframe[], opts: KeyframeAnimationOptions): Animation | null {
  if (reduced()) return el.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: DUR.fast });
  return el.animate(frames, opts);
}

/** «Пружинка» — подтверждение действия (покупка, новое значение). */
export function pop(el: Element | null, k = 1.12): void {
  if (!el) return;
  play(el, [{ transform: 'scale(1)' }, { transform: `scale(${k})` }, { transform: 'scale(1)' }], { duration: DUR.slow, easing: EASE.spring });
}

/** Тряска — отказ (не хватает денег) или полученный урон. */
export function shake(el: Element | null, px = 6): void {
  if (!el) return;
  play(el, [0, -px, px, -px * 0.6, px * 0.6, -px * 0.3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 380, easing: 'linear' });
}

/** Волна от точки касания внутри кнопки. Вешается один раз на весь документ. */
export function installRipples(selector: string): void {
  document.addEventListener('pointerdown', (e) => {
    const host = (e.target as HTMLElement).closest<HTMLElement>(selector);
    if (!host || reduced()) return;
    const r = host.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 1.6;
    const dot = document.createElement('span');
    dot.className = 'ripple';
    dot.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    host.appendChild(dot);
    dot.animate([{ transform: 'scale(0)', opacity: 0.35 }, { transform: 'scale(1)', opacity: 0 }], { duration: 520, easing: EASE.out })
      .onfinish = () => dot.remove();
  }, { passive: true });
}

/** Всплывающий текст (+10, −25) в точке экрана, улетает вверх. */
export function floatText(text: string, x: number, y: number, cls = ''): void {
  const el = document.createElement('div');
  el.className = `float-text ${cls}`;
  el.textContent = text;
  el.style.left = `${x}px`; el.style.top = `${y}px`;
  document.body.appendChild(el);
  const a = play(el, [
    { transform: 'translate(-50%, -50%) scale(.6)', opacity: 0 },
    { transform: 'translate(-50%, -90%) scale(1.15)', opacity: 1, offset: 0.2 },
    { transform: 'translate(-50%, -160%) scale(1)', opacity: 1, offset: 0.7 },
    { transform: 'translate(-50%, -200%) scale(.95)', opacity: 0 },
  ], { duration: DUR.reward, easing: EASE.out });
  if (a) a.onfinish = () => el.remove(); else el.remove();
}

/**
 * Монетки летят из точки подбора к счётчику денег по дуге.
 * @returns промис — когда долетела последняя монета (чтобы «щёлкнуть» счётчиком)
 */
export function flyCoins(from: { x: number; y: number }, to: Element, count: number): Promise<void> {
  const t = to.getBoundingClientRect();
  const tx = t.left + t.width / 2, ty = t.top + t.height / 2;
  const n = reduced() ? 0 : lowfx() ? Math.min(count, 2) : count;
  if (n === 0) return Promise.resolve();
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('div');
    c.className = 'fly-coin';
    c.style.left = `${from.x}px`; c.style.top = `${from.y}px`;
    document.body.appendChild(c);
    const dx = tx - from.x, dy = ty - from.y;
    // разлёт в стороны, затем дуга к счётчику
    const sx = (Math.random() - 0.5) * 70, sy = -30 - Math.random() * 40;
    const a = c.animate([
      { transform: 'translate(-50%, -50%) scale(.4)', opacity: 0 },
      { transform: `translate(calc(-50% + ${sx}px), calc(-50% + ${sy}px)) scale(1.1)`, opacity: 1, offset: 0.25 },
      { transform: `translate(calc(-50% + ${dx * 0.6 + sx * 0.3}px), calc(-50% + ${dy * 0.35 + sy}px)) scale(.9)`, opacity: 1, offset: 0.6 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.55)`, opacity: 0.9 },
    ], { duration: 650 + i * 70, delay: i * 45, easing: EASE.inOut });
    jobs.push(new Promise((res) => { a.onfinish = () => { c.remove(); res(); }; }));
  }
  return Promise.all(jobs).then(() => undefined);
}

/** Россыпь искр вокруг элемента — покупка, победа. */
export function sparkle(el: Element | null, count = 10): void {
  if (!el || reduced()) return;
  const r = el.getBoundingClientRect();
  const n = lowfx() ? Math.ceil(count / 2) : count;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('div');
    s.className = 'spark';
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    s.style.left = `${cx}px`; s.style.top = `${cy}px`;
    document.body.appendChild(s);
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.5;
    const dist = Math.max(r.width, r.height) * (0.45 + Math.random() * 0.35);
    s.animate([
      { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0)`, opacity: 0 },
    ], { duration: 600 + Math.random() * 250, easing: EASE.out }).onfinish = () => s.remove();
  }
}

/** Плавная смена числа (деньги, счёт). */
export function countTo(el: HTMLElement, to: number, ms = 600, prefix = ''): void {
  const from = Number(el.dataset.v ?? to);
  el.dataset.v = String(to);
  if (from === to || reduced()) { el.textContent = prefix + to; return; }
  const t0 = performance.now();
  const step = (now: number): void => {
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + Math.round(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
