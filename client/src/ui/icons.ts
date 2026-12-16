import type { GearId, WeaponId } from '../engine/types';

/** Силуэты оружия и снаряжения для магазина и HUD (SVG, viewBox 120×40). */
const W = (body: string): string => `<svg viewBox="0 0 120 40" fill="none" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const fill = '#f4ead8', dark = '#2a2622', acc = '#f2a33a';

export const WEAPON_ICONS: Record<WeaponId, string> = {
  pistol: W(`<path d="M38 12h40v8H58l-3 14h-9l3-14h-11z" fill="${fill}"/><rect x="40" y="14" width="34" height="2" fill="${dark}"/><circle cx="56" cy="22" r="2.5" stroke="${acc}" stroke-width="1.5"/>`),
  smg: W(`<path d="M24 13h58v8H66l-2 6h-6l-1 9h-8l1-9h-4l-2 5h-7l2-5h-4v-6H24z" fill="${fill}"/><rect x="82" y="15" width="12" height="3" fill="${fill}"/><rect x="58" y="21" width="5" height="12" fill="${dark}"/><rect x="28" y="15" width="40" height="2" fill="${acc}"/>`),
  shotgun: W(`<path d="M8 22l14-6h80v6H44l-6 10H26l4-8z" fill="${fill}"/><rect x="50" y="22" width="30" height="5" rx="2" fill="${acc}"/><rect x="60" y="13" width="42" height="3" fill="${fill}"/>`),
  rifle: W(`<path d="M6 20l16-6h70v6H62l-4 14h-8l2-14h-6l-6 8H26z" fill="${fill}"/><rect x="92" y="15" width="22" height="3" fill="${fill}"/><path d="M48 20l6 12h6l-4-12z" fill="${dark}"/><rect x="46" y="10" width="20" height="4" fill="${acc}"/>`),
  sniper: W(`<path d="M2 22l18-7h60v6H52l-6 10H24z" fill="${fill}"/><rect x="80" y="16" width="38" height="2.5" fill="${fill}"/><rect x="40" y="7" width="28" height="6" rx="3" fill="${acc}"/><rect x="50" y="13" width="3" height="3" fill="${fill}"/><path d="M90 18l-4 12M94 18l4 12" stroke="${fill}" stroke-width="2"/>`),
};

export const GEAR_ICONS: Record<GearId, string> = {
  helmet: W(`<path d="M40 30c0-12 9-20 20-20s20 8 20 20z" fill="#7a8240"/><path d="M36 30h48v4H36z" fill="${fill}"/><path d="M46 18c4-4 9-5 14-5" stroke="${acc}" stroke-width="2"/>`),
  boots: W(`<path d="M44 6h12v18l14 4c4 1 6 4 6 8H44z" fill="#8c5a3c"/><path d="M44 32h32v4H44z" fill="${fill}"/><path d="M26 16h12M22 22h14M26 28h10" stroke="${acc}" stroke-width="2.5" stroke-linecap="round"/>`),
  stabilizer: W(`<circle cx="60" cy="20" r="13" stroke="${fill}" stroke-width="3"/><circle cx="60" cy="20" r="3" fill="${acc}"/><path d="M60 2v10M60 28v10M42 20h10M68 20h10" stroke="${fill}" stroke-width="3"/>`),
  medkit: W(`<rect x="40" y="8" width="40" height="28" rx="5" fill="#e5483b"/><path d="M60 14v16M52 22h16" stroke="#fff" stroke-width="5"/><rect x="52" y="4" width="16" height="5" rx="2" fill="${fill}"/>`),
};
