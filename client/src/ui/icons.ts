import { serverAsset } from '../engine/ServerUrl';
import type { GearId, WeaponId } from '../engine/types';

/**
 * Иконки оружия и снаряжения в мультяшном стиле: округлые формы, мягкие градиенты,
 * тёмный контур, блики и падающая тень. viewBox у всех 120×40, чтобы магазин, HUD
 * и полоска комплекта не поменяли раскладку.
 *
 * Градиенты объявлены один раз в скрытом <svg> на странице (ensureIconDefs), а иконки
 * ссылаются на них по id. Так одна и та же иконка может стоять в нескольких местах
 * без повторяющихся id, и градиенты не пропадают, когда карточка скрыта.
 */
const DEFS = `
<linearGradient id="hs-steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2f4f7"/><stop offset=".55" stop-color="#b9bfc9"/><stop offset="1" stop-color="#7d8594"/></linearGradient>
<linearGradient id="hs-dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b7180"/><stop offset="1" stop-color="#3a3e4a"/></linearGradient>
<linearGradient id="hs-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe27a"/><stop offset=".6" stop-color="#ffb52e"/><stop offset="1" stop-color="#e07b12"/></linearGradient>
<linearGradient id="hs-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d98c4e"/><stop offset="1" stop-color="#8a4b22"/></linearGradient>
<linearGradient id="hs-olive" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b3c25e"/><stop offset="1" stop-color="#5f6b2c"/></linearGradient>
<linearGradient id="hs-leather" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c77a4a"/><stop offset="1" stop-color="#6e3c20"/></linearGradient>
<linearGradient id="hs-red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff8a7a"/><stop offset=".6" stop-color="#ef4b3c"/><stop offset="1" stop-color="#b52a20"/></linearGradient>
<radialGradient id="hs-lens" cx=".35" cy=".35" r=".7"><stop offset="0" stop-color="#bff3ff"/><stop offset=".5" stop-color="#3fa9d6"/><stop offset="1" stop-color="#14466b"/></radialGradient>`;

export function ensureIconDefs(): void {
  if (typeof document === 'undefined' || document.getElementById('hs-icon-defs')) return;
  const holder = document.createElement('div');
  holder.innerHTML = `<svg id="hs-icon-defs" width="0" height="0" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden"><defs>${DEFS}</defs></svg>`;
  document.body.prepend(holder.firstElementChild as SVGSVGElement);
}
if (typeof document !== 'undefined') {
  if (document.body) ensureIconDefs();
  else document.addEventListener('DOMContentLoaded', ensureIconDefs, { once: true });
}

const LINE = '#2a2230';
/** Корпус с контуром: заливка градиентом, скруглённые углы линий. */
const part = (d: string, fill: string, w = 2): string =>
  `<path d="${d}" fill="url(#hs-${fill})" stroke="${LINE}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
const rect = (x: number, y: number, w: number, h: number, r: number, fill: string, sw = 2): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="url(#hs-${fill})" stroke="${LINE}" stroke-width="${sw}"/>`;
/** Белый блик сверху детали. */
const shine = (x: number, y: number, w: number, h = 2.2): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="#fff" opacity=".55"/>`;
/** Мягкая тень под предметом. */
const ground = (cx: number, rx: number): string => `<ellipse cx="${cx}" cy="37.5" rx="${rx}" ry="2" fill="#000" opacity=".22"/>`;
/** Искорка-блик, как у новенькой вещи. */
const spark = (x: number, y: number, s = 3): string =>
  `<path d="M${x} ${y - s}q.6 ${s - .6} ${s} ${s}q-${s - .6} .6-${s} ${s}q-.6-${s - .6}-${s}-${s}q${s - .6}-.6 ${s}-${s}z" fill="#fff" opacity=".9"/>`;

const W = (body: string): string =>
  `<svg viewBox="0 0 120 40" fill="none" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

export const WEAPON_ICONS: Record<WeaponId, string> = {
  pistol: W(
    ground(58, 20) +
    part('M48 21h9l-2.5 13.5a2 2 0 0 1-2 1.5h-5a1.6 1.6 0 0 1-1.6-1.9z', 'wood') +
    part('M38 15a4 4 0 0 1 4-4h34a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4H42a4 4 0 0 1-4-4z', 'steel') +
    shine(42, 13, 32) +
    `<path d="M56 22q1 5 6 5" stroke="${LINE}" stroke-width="2" stroke-linecap="round"/>` +
    `<circle cx="74" cy="16.5" r="1.6" fill="${LINE}"/>` + spark(70, 8)),

  smg: W(
    ground(58, 34) +
    part('M58 22h6v12a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z', 'gold') +
    part('M44 22h8l-2 9a2 2 0 0 1-2 1.6h-4a1.6 1.6 0 0 1-1.6-1.9z', 'dark') +
    part('M24 16a4 4 0 0 1 4-4h50a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4H28a4 4 0 0 1-4-4z', 'steel') +
    rect(81, 14, 13, 4, 2, 'dark', 1.6) +
    shine(28, 14, 46) +
    `<rect x="30" y="18" width="26" height="2" rx="1" fill="url(#hs-gold)"/>` + spark(88, 9)),

  shotgun: W(
    ground(56, 46) +
    part('M8 24q0-6 6-7l14-2h16v8H34l-8 10a3 3 0 0 1-2.4 1.2H13a2 2 0 0 1-1.9-2.6z', 'wood') +
    rect(42, 15, 62, 6, 3, 'steel') +
    rect(50, 21, 32, 6, 3, 'wood', 1.8) +
    `<path d="M56 22v4M62 22v4M68 22v4M74 22v4" stroke="${LINE}" stroke-width="1.2" opacity=".5" stroke-linecap="round"/>` +
    rect(40, 20, 6, 6, 2, 'gold', 1.6) +
    shine(46, 16.2, 54, 1.8) + shine(14, 17.5, 16) + spark(104, 9)),

  rifle: W(
    ground(60, 50) +
    part('M6 22q0-6 6-7l12-2h14v9H28l-6 9a3 3 0 0 1-2.4 1.2H11a2 2 0 0 1-1.9-2.6z', 'dark') +
    part('M50 22h9l3 11a1.6 1.6 0 0 1-1.6 2h-5a2 2 0 0 1-1.9-1.4z', 'gold') +
    part('M66 22h7l-1.5 9a2 2 0 0 1-2 1.6h-3a1.6 1.6 0 0 1-1.6-1.9z', 'dark') +
    part('M34 16a4 4 0 0 1 4-4h52a4 4 0 0 1 4 4v2a4 4 0 0 1-4 4H38a4 4 0 0 1-4-4z', 'steel') +
    rect(92, 14, 22, 4, 2, 'steel', 1.6) +
    rect(46, 6, 20, 6, 3, 'dark', 1.8) +
    `<circle cx="64" cy="9" r="2" fill="url(#hs-lens)"/>` +
    shine(38, 13.5, 50) + spark(112, 8)),

  sniper: W(
    ground(60, 56) +
    part('M2 24q0-6 6-7l14-2h20v8H30l-7 9a3 3 0 0 1-2.4 1.2H8a2 2 0 0 1-1.9-2.6z', 'wood') +
    `<path d="M92 19l-5 12M96 19l5 12" stroke="${LINE}" stroke-width="3.6" stroke-linecap="round"/>` +
    `<path d="M92 19l-5 12M96 19l5 12" stroke="url(#hs-dark)" stroke-width="1.8" stroke-linecap="round"/>` +
    part('M38 17a3.5 3.5 0 0 1 3.5-3.5H80a3.5 3.5 0 0 1 3.5 3.5v2.5A3.5 3.5 0 0 1 80 23H41.5A3.5 3.5 0 0 1 38 19.5z', 'steel') +
    rect(82, 15, 36, 3.5, 1.75, 'steel', 1.5) +
    part('M50 13h4v2h-4zM62 13h4v2h-4z', 'dark', 1.2) +
    rect(42, 5, 30, 8, 4, 'gold', 1.8) +
    `<circle cx="70" cy="9" r="3" fill="url(#hs-lens)" stroke="${LINE}" stroke-width="1.4"/>` +
    shine(45, 6.5, 20, 2) + shine(42, 14.8, 36, 1.6) + spark(78, 4, 2.5)),
};

export const GEAR_ICONS: Record<GearId, string> = {
  helmet: W(
    ground(60, 24) +
    part('M40 31q0-21 20-21t20 21z', 'olive') +
    rect(36, 29, 48, 6, 3, 'olive') +
    `<path d="M47 19q5-6 13-6" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".55"/>` +
    `<path d="M44 26h32" stroke="${LINE}" stroke-width="1.4" opacity=".35" stroke-linecap="round"/>` +
    rect(55, 15, 10, 6, 2, 'gold', 1.5) + spark(78, 10)),

  boots: W(
    ground(62, 22) +
    `<path d="M24 14h11M20 20h13M24 26h9" stroke="url(#hs-gold)" stroke-width="3" stroke-linecap="round"/>` +
    part('M46 8a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v15l13 3.5q6 1.6 6 6.5v1H46z', 'leather') +
    rect(44, 31, 38, 5, 2.5, 'dark', 1.8) +
    `<path d="M49 12h9M49 16h9M49 20h9" stroke="url(#hs-gold)" stroke-width="1.6" stroke-linecap="round"/>` +
    shine(48.5, 7, 8, 1.8) + spark(84, 14)),

  stabilizer: W(
    ground(60, 16) +
    `<path d="M60 2.5v9M60 28.5v9M42.5 20h9M68.5 20h9" stroke="${LINE}" stroke-width="5" stroke-linecap="round"/>` +
    `<path d="M60 2.5v9M60 28.5v9M42.5 20h9M68.5 20h9" stroke="url(#hs-steel)" stroke-width="2.6" stroke-linecap="round"/>` +
    `<circle cx="60" cy="20" r="12" fill="url(#hs-steel)" stroke="${LINE}" stroke-width="2"/>` +
    `<circle cx="60" cy="20" r="8" fill="none" stroke="${LINE}" stroke-width="1" opacity=".35"/>` +
    `<circle cx="60" cy="20" r="4" fill="url(#hs-gold)" stroke="${LINE}" stroke-width="1.5"/>` +
    `<path d="M52 14q4-5 10-5" stroke="#fff" stroke-width="2.2" stroke-linecap="round" opacity=".6"/>` + spark(76, 8)),

  medkit: W(
    ground(60, 22) +
    `<path d="M53 9V6.5A2.5 2.5 0 0 1 55.5 4h9A2.5 2.5 0 0 1 67 6.5V9" stroke="${LINE}" stroke-width="4.6" stroke-linecap="round"/>` +
    `<path d="M53 9V6.5A2.5 2.5 0 0 1 55.5 4h9A2.5 2.5 0 0 1 67 6.5V9" stroke="url(#hs-gold)" stroke-width="2.2" stroke-linecap="round"/>` +
    rect(40, 9, 40, 27, 7, 'red') +
    shine(45, 11.5, 30, 3) +
    `<path d="M60 16v14M53 23h14" stroke="${LINE}" stroke-width="7.5" stroke-linecap="round"/>` +
    `<path d="M60 16v14M53 23h14" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/>` + spark(82, 9)),
};

/**
 * Свои картинки вместо нарисованных иконок: положи файлы в custom/icons/ с именами
 * pistol, smg, shotgun, rifle, sniper, helmet, boots, stabilizer, medkit (.png, .webp или .jpg).
 * Чего нет — остаётся нарисованная иконка. onChange вызывается, когда что-то заменилось.
 */
export function loadIconOverrides(onChange: () => void): void {
  const ids = [...Object.keys(WEAPON_ICONS), ...Object.keys(GEAR_ICONS)];
  const exts = ['png', 'webp', 'jpg', 'jpeg'];
  for (const id of ids) {
    const tryExt = (i: number): void => {
      if (i >= exts.length) return;
      const src = serverAsset(`icons/${id}.${exts[i]}`);
      const img = new Image();
      img.onload = () => {
        const html = `<img class="icon-img" src="${src}" alt="" draggable="false">`;
        if (id in WEAPON_ICONS) WEAPON_ICONS[id as WeaponId] = html; else GEAR_ICONS[id as GearId] = html;
        onChange();
      };
      img.onerror = () => tryExt(i + 1);
      img.src = src;
    };
    tryExt(0);
  }
}
