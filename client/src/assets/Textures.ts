import * as THREE from 'three';
import { Fbm, mulberry32 } from './Noise';

/**
 * Процедурные PBR-текстуры: albedo, normal (из карты высот), roughness, AO.
 * Всё бесшовное, генерируется на старте (с прогрессом на экране загрузки).
 */
export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap: THREE.Texture;
  /** размер одного тайла текстуры в метрах */
  tile: number;
  metalness: number;
}

type Rgb = [number, number, number];
const hex = (h: string): Rgb => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Описание текстуры как функции от (u,v): цвет, высота, шероховатость. */
interface Recipe { tile: number; metalness: number; normalStrength: number; fn: (u: number, v: number) => { c: Rgb; h: number; r: number } }

function bake(size: number, recipe: Recipe): PbrSet {
  const n = size * size;
  const col = new Uint8ClampedArray(n * 4), rough = new Uint8ClampedArray(n * 4), ao = new Uint8ClampedArray(n * 4), nrm = new Uint8ClampedArray(n * 4);
  const height = new Float32Array(n);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const s = recipe.fn(x / size, y / size);
    col[i * 4] = s.c[0]; col[i * 4 + 1] = s.c[1]; col[i * 4 + 2] = s.c[2]; col[i * 4 + 3] = 255;
    const r = clamp01(s.r) * 255;
    rough[i * 4] = r; rough[i * 4 + 1] = r; rough[i * 4 + 2] = r; rough[i * 4 + 3] = 255;
    height[i] = s.h;
  }
  // нормали и AO из высот (Собель с заворотом по краям, чтобы текстура осталась бесшовной)
  const H = (x: number, y: number): number => height[((y + size) % size) * size + ((x + size) % size)];
  const k = recipe.normalStrength;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x - 1, y) + H(x - 1, y + 1));
    const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x, y - 1) + H(x + 1, y - 1));
    let nx = -dx * k, ny = -dy * k, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    nrm[i * 4] = (nx * 0.5 + 0.5) * 255; nrm[i * 4 + 1] = (-ny * 0.5 + 0.5) * 255; nrm[i * 4 + 2] = (nz * 0.5 + 0.5) * 255; nrm[i * 4 + 3] = 255;
    // AO: насколько точка ниже соседей в радиусе 3 пикселя
    let occ = 0;
    for (let oy = -3; oy <= 3; oy += 3) for (let ox = -3; ox <= 3; ox += 3) occ += Math.max(0, H(x + ox, y + oy) - height[i]);
    const a = clamp01(1 - occ * 1.4) * 255;
    ao[i * 4] = a; ao[i * 4 + 1] = a; ao[i * 4 + 2] = a; ao[i * 4 + 3] = 255;
  }
  const mk = (data: Uint8ClampedArray, srgb: boolean): THREE.DataTexture => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: mk(col, true), normalMap: mk(nrm, false), roughnessMap: mk(rough, false), aoMap: mk(ao, false), tile: recipe.tile, metalness: recipe.metalness };
}

// ---------- Рецепты ----------
const RECIPES: Record<string, () => Recipe> = {
  sand: () => {
    const f = new Fbm(4, 5, 11), g = new Fbm(16, 3, 12), r = mulberry32(5);
    const pebbles = Array.from({ length: 40 }, () => [r(), r(), 0.004 + r() * 0.01] as const);
    const a = hex('#D9B26F'), b = hex('#B98A52'), c = hex('#EBCB8C');
    return { tile: 6, metalness: 0, normalStrength: 2.2, fn: (u, v) => {
      const n = f.sample(u, v), w = g.sample(u, v);
      const ripple = Math.sin((v + n * 0.35) * Math.PI * 2 * 14) * 0.5 + 0.5;
      let h = ripple * 0.25 + n * 0.5 + w * 0.2, col = mix(mix(b, a, n * 1.2), c, ripple * 0.25);
      for (const [px, py, pr] of pebbles) {
        let dx = Math.abs(u - px), dy = Math.abs(v - py); dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy);
        const d = Math.hypot(dx, dy);
        if (d < pr) { const t = 1 - d / pr; h += t * 0.8; col = mix(col, hex('#8d7458'), Math.min(1, t * 2)); }
      }
      return { c: col, h, r: 0.85 + w * 0.15 };
    } };
  },
  darksand: () => {
    const f = new Fbm(4, 5, 21), g = new Fbm(32, 2, 22);
    const a = hex('#B98F5A'), b = hex('#8C5A3C');
    return { tile: 5, metalness: 0, normalStrength: 2.5, fn: (u, v) => {
      const n = f.sample(u, v), w = g.sample(u, v);
      const tracks = Math.pow(Math.abs(Math.sin(u * Math.PI * 2 * 3 + n * 2)), 18);   // колеи
      return { c: mix(mix(b, a, n), hex('#7a5236'), tracks * 0.4), h: n * 0.6 + w * 0.3 - tracks * 0.3, r: 0.9 };
    } };
  },
  stone: () => {
    const f = new Fbm(8, 4, 31), r = mulberry32(31), tint = Array.from({ length: 64 }, () => r());
    const a = hex('#CDB48C'), b = hex('#A88B63');
    return { tile: 3, metalness: 0, normalStrength: 3, fn: (u, v) => {
      const row = Math.floor(v * 4), off = row % 2 ? 0.125 : 0;
      const cu = ((u + off) * 4) % 1, cv = (v * 4) % 1;
      const cell = Math.floor(((u + off) % 1) * 4) + row * 4;
      const edge = Math.min(cu, 1 - cu, cv, 1 - cv);
      const mortar = edge < 0.05 ? 1 : 0;
      const n = f.sample(u, v);
      const bevel = Math.min(1, edge / 0.08);
      const c = mortar ? hex('#7f6a4f') : mix(b, a, tint[cell % 64] * 0.6 + n * 0.4);
      return { c, h: mortar ? 0 : 0.4 + bevel * 0.4 + n * 0.2, r: mortar ? 1 : 0.75 + n * 0.2 };
    } };
  },
  concrete: () => {
    const f = new Fbm(4, 6, 41), g = new Fbm(64, 2, 42), cr = new Fbm(8, 4, 43);
    const a = hex('#9A9B92'), b = hex('#7B7C74');
    return { tile: 4, metalness: 0, normalStrength: 2, fn: (u, v) => {
      const n = f.sample(u, v), s = g.sample(u, v);
      const seam = (u % 0.5 < 0.006 || v % 0.5 < 0.006) ? 1 : 0;
      const crack = Math.abs(cr.sample(u, v) - 0.5) < 0.008 ? 1 : 0;   // тонкие трещины
      return { c: mix(mix(b, a, n), hex('#55564f'), Math.max(seam, crack) * 0.8), h: n * 0.4 + s * 0.15 - seam * 0.6 - crack * 0.5, r: 0.82 + s * 0.15 };
    } };
  },
  tiles: () => {
    const f = new Fbm(8, 3, 51);
    return { tile: 2, metalness: 0, normalStrength: 3, fn: (u, v) => {
      const cu = (u * 4) % 1, cv = (v * 4) % 1, edge = Math.min(cu, 1 - cu, cv, 1 - cv);
      const checker = (Math.floor(u * 4) + Math.floor(v * 4)) % 2;
      const n = f.sample(u, v);
      const grout = edge < 0.04;
      const c = grout ? hex('#6f6656') : mix(checker ? hex('#B5A78C') : hex('#9D8F75'), hex('#c9bca0'), n * 0.3);
      return { c, h: grout ? 0 : 0.6 + n * 0.1, r: grout ? 1 : 0.55 + n * 0.25 };
    } };
  },
  asphalt: () => {
    const f = new Fbm(8, 5, 61), r = mulberry32(62);
    const grains = new Float32Array(256 * 256); for (let i = 0; i < grains.length; i++) grains[i] = r();
    return { tile: 4, metalness: 0, normalStrength: 1.5, fn: (u, v) => {
      const n = f.sample(u, v), gr = grains[((v * 256) | 0) * 256 + ((u * 256) | 0)];
      const c = mix(hex('#3b3b3d'), hex('#56565a'), n * 0.8 + (gr > 0.93 ? 0.4 : 0));
      return { c, h: n * 0.3 + (gr > 0.85 ? gr * 0.4 : 0), r: 0.92 - (gr > 0.97 ? 0.3 : 0) };
    } };
  },
  metal: () => {
    const f = new Fbm(8, 4, 71);
    return { tile: 1.5, metalness: 0.85, normalStrength: 4, fn: (u, v) => {
      // рифлёный лист: диагональные «зёрна»
      const gu = (u * 8) % 1, gv = (v * 8) % 1, alt = (Math.floor(u * 8) + Math.floor(v * 8)) % 2;
      const a = alt ? (gu - gv) : (gu + gv - 1);
      const bump = Math.max(0, 1 - Math.abs(a) * 8) * (Math.min(gu, 1 - gu, gv, 1 - gv) > 0.15 ? 1 : 0);
      const n = f.sample(u, v);
      return { c: mix(hex('#5d6770'), hex('#8a949c'), bump * 0.5 + n * 0.3), h: bump * 0.7 + n * 0.1, r: 0.45 + n * 0.3 - bump * 0.15 };
    } };
  },
  plaster: () => { // стены, дома
    const f = new Fbm(4, 6, 81), cr = new Fbm(8, 3, 82);
    return { tile: 3, metalness: 0, normalStrength: 2.5, fn: (u, v) => {
      const n = f.sample(u, v), crack = Math.abs(cr.sample(u, v) - 0.5) < 0.006;
      const c = mix(hex('#c9ad7f'), hex('#e6d1a6'), n);
      return { c: crack ? hex('#8b7352') : mix(c, hex('#a88a5e'), Math.max(0, 0.6 - v) * 0.4 * n), h: n * 0.5 - (crack ? 0.4 : 0), r: 0.9 };
    } };
  },
  wood: () => {
    const f = new Fbm(4, 5, 91), g = new Fbm(2, 3, 92);
    return { tile: 1.2, metalness: 0, normalStrength: 2.5, fn: (u, v) => {
      const plank = Math.floor(v * 5), pv = (v * 5) % 1;
      const grain = Math.sin((u * 30 + g.sample(u, v + plank * 0.2) * 8) * Math.PI) * 0.5 + 0.5;
      const gap = pv < 0.05 || pv > 0.95;
      const n = f.sample(u, v);
      const c = gap ? hex('#3d2a17') : mix(hex('#8b5a2b'), hex('#b07a43'), grain * 0.5 + n * 0.3 + (plank % 2) * 0.1);
      return { c, h: gap ? 0 : 0.5 + grain * 0.15, r: 0.75 + n * 0.2 };
    } };
  },
  corrugated: () => { // контейнеры: белый, красится через material.color
    const f = new Fbm(4, 5, 101), rust = new Fbm(4, 4, 102);
    return { tile: 2.4, metalness: 0.55, normalStrength: 6, fn: (u, v) => {
      const ridge = Math.abs(((u * 12) % 1) - 0.5) * 2;   // трапециевидный профиль
      const prof = Math.min(1, Math.max(0, (ridge - 0.25) * 2));
      const rs = rust.sample(u, v), n = f.sample(u, v);
      const rusty = Math.max(0, rs - 0.55) * 3 * (0.5 + v * 0.8);  // ржавые потёки ниже
      const c = mix([235, 235, 235], hex('#8a4a2a'), clamp01(rusty));
      return { c: mix(c, [200, 200, 200], n * 0.2), h: prof, r: 0.5 + rusty * 0.4 + n * 0.1 };
    } };
  },
  steel: () => {
    const f = new Fbm(64, 2, 111), g = new Fbm(4, 4, 112);
    return { tile: 1, metalness: 0.9, normalStrength: 0.8, fn: (u, v) => {
      const brushed = f.sample(u * 0.02, v);   // вытянутые штрихи
      const n = g.sample(u, v);
      return { c: mix(hex('#4f565c'), hex('#7d868e'), brushed * 0.6 + n * 0.3), h: brushed * 0.3, r: 0.35 + n * 0.25 };
    } };
  },
  fabric: () => { // ткань формы: белая, цвет игрока через material.color
    const f = new Fbm(8, 3, 121);
    return { tile: 0.4, metalness: 0, normalStrength: 2, fn: (u, v) => {
      const weave = (Math.sin(u * Math.PI * 64) * Math.sin(v * Math.PI * 64)) * 0.5 + 0.5;
      const n = f.sample(u, v);
      const c = mix([215, 215, 215], [250, 250, 250], n * 0.6 + weave * 0.2);
      return { c, h: weave * 0.3 + n * 0.2, r: 0.9 };
    } };
  },
  rock: () => {
    const f = new Fbm(4, 6, 131), g = new Fbm(16, 3, 132);
    return { tile: 2, metalness: 0, normalStrength: 3.5, fn: (u, v) => {
      const n = f.sample(u, v), s = g.sample(u, v);
      const strata = Math.sin((v + n * 0.3) * Math.PI * 2 * 6) * 0.5 + 0.5;   // слоистость
      return { c: mix(hex('#8c6e4f'), hex('#c2a079'), n * 0.7 + strata * 0.3), h: n * 0.7 + strata * 0.2 + s * 0.2, r: 0.85 };
    } };
  },
};

/** Перекрашенный процедурный рецепт — запасной вариант для фото-материалов, если картинки не загрузились. */
const tinted = (base: string, col: string, tile?: number): (() => Recipe) => () => {
  const r = RECIPES[base](), t = hex(col);
  return { ...r, tile: tile ?? r.tile, fn: (u, v) => { const s = r.fn(u, v); return { ...s, c: [s.c[0] * t[0] / 255, s.c[1] * t[1] / 255, s.c[2] * t[2] / 255] }; } };
};
Object.assign(RECIPES, {
  grass: tinted('darksand', '#6f9e48'), mud: tinted('darksand', '#8a6a48'), snow: tinted('plaster', '#f3f7ff'),
  regolith: tinted('concrete', '#a9a9ad'), marsdust: tinted('sand', '#e0805a'), office: tinted('tiles', '#dcd8d0'),
  carpet: tinted('fabric', '#ffffff', 0.6), bark: tinted('wood', '#6b5236'),
});

export type TexName = keyof typeof RECIPES | 'grass' | 'mud' | 'snow' | 'regolith' | 'marsdust' | 'office' | 'carpet' | 'bark';
export const TEXTURE_NAMES = Object.keys(RECIPES) as TexName[];
/** Какие материалы получили фото-текстуры (для отладки и подбора тона). */
export const PHOTO = new Set<string>();

const cache = new Map<string, PbrSet>();

/**
 * Фото-текстуры (CC0 с Poly Haven) и свои картинки вместо процедурных.
 * Лежат в client/public/textures/<имя>/<имя>_<канал>.<ext> и перечислены в client/public/textures/manifest.json.
 * Формат записи:
 *   "sand": { "tile": 1.5, "ext": "webp", "maps": ["albedo", "normal", "arm"] }   — tile = сколько метров на один повтор
 *   "wood": ["albedo"]                                                            — старый формат (PNG)
 * Каналы: albedo (цвет), normal (OpenGL), roughness, ao, arm (R = AO, G = шероховатость — как в glTF).
 * Чего нет в манифесте — рисуется кодом, как раньше. Картинки должны быть бесшовными (tileable).
 */
type Channel = 'albedo' | 'normal' | 'roughness' | 'ao' | 'arm';
type Slot = keyof Pick<PbrSet, 'map' | 'normalMap' | 'roughnessMap' | 'aoMap'>;
const SLOTS: Record<Channel, Slot[]> = { albedo: ['map'], normal: ['normalMap'], roughness: ['roughnessMap'], ao: ['aoMap'], arm: ['roughnessMap', 'aoMap'] };
type Entry = Channel[] | { tile?: number; ext?: string; maps: Channel[] };

/** Картинка → текстура; если она больше maxSize, уменьшаем на канвасе (экономия видеопамяти на телефонах). */
function toTexture(img: HTMLImageElement, maxSize: number, srgb: boolean): THREE.Texture {
  let src: HTMLImageElement | HTMLCanvasElement = img;
  if (img.naturalWidth > maxSize) {
    const c = document.createElement('canvas');
    c.width = maxSize; c.height = Math.round(maxSize * img.naturalHeight / img.naturalWidth);
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    src = c;
  }
  const t = new THREE.Texture(src);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

let manifestP: Promise<Record<string, Entry> | null> | null = null;
function loadManifest(): Promise<Record<string, Entry> | null> {
  return (manifestP ??= fetch('textures/manifest.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() as Promise<Record<string, Entry>> : null)).catch(() => null));
}

async function loadOverrides(maxSize: number, onProgress: (k: number) => void): Promise<void> {
  const manifest = await loadManifest();
  if (!manifest) return;
  const jobs = Object.entries(manifest).flatMap(([name, e]) => {
    const maps = Array.isArray(e) ? e : e.maps, ext = Array.isArray(e) ? 'png' : e.ext ?? 'png';
    if (!Array.isArray(e) && e.tile && cache.has(name)) cache.get(name)!.tile = e.tile;
    return maps.map((ch) => ({ name, ch, ext }));
  }).filter(({ name, ch }) => cache.has(name) && SLOTS[ch]);
  let done = 0;
  await Promise.all(jobs.map(async ({ name, ch, ext }) => {
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = `textures/${name}/${name}_${ch}.${ext}`;
      await img.decode();
      const t = toTexture(img, ch === 'albedo' ? maxSize : Math.min(maxSize, 512), ch === 'albedo');
      const set = cache.get(name)!;
      for (const slot of SLOTS[ch]) set[slot] = t;
      if (ch === 'albedo') PHOTO.add(name);
    } catch (e) {
      console.warn(`Текстура ${name}_${ch}.${ext} не загрузилась, оставляю процедурную`, e);
    }
    onProgress(++done / jobs.length);
  }));
}

/** Запекает все текстуры по одной, отдавая управление браузеру между ними (для прогресс-бара). */
export async function bakeAll(size: number, photoSize: number, onProgress: (k: number) => void): Promise<void> {
  let i = 0;
  const manifest = await loadManifest();
  for (const name of TEXTURE_NAMES) {
    // если есть фото-цвет, процедурный набор нужен только как запасной — печём крошечный
    const e = manifest?.[name], photo = !!e && (Array.isArray(e) ? e : e.maps).includes('albedo');
    if (!cache.has(name)) cache.set(name, bake(photo ? 32 : size, RECIPES[name]()));
    onProgress((++i / TEXTURE_NAMES.length) * 0.5);
    await new Promise((r) => setTimeout(r, 0));
  }
  await loadOverrides(photoSize, (k) => onProgress(0.5 + k * 0.5));
  onProgress(1);
}

export function tex(name: TexName): PbrSet {
  let t = cache.get(name);
  if (!t) { t = bake(256, RECIPES[name]()); cache.set(name, t); }
  return t;
}
