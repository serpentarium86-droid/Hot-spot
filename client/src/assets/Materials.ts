import * as THREE from 'three';
import { tex, type TexName } from './Textures';
import { patchPuddles } from '../shaders/patches';

/** PBR-материал из процедурного набора текстур. UV геометрии должны быть в метрах. */
export function pbr(name: TexName, opts: { color?: THREE.ColorRepresentation; roughness?: number; metalness?: number; normalScale?: number; emissive?: THREE.ColorRepresentation; emissiveIntensity?: number } = {}): THREE.MeshStandardMaterial {
  const t = tex(name);
  const rep = 1 / t.tile;
  const clone = (x: THREE.Texture): THREE.Texture => { const c = x.clone(); c.repeat.set(rep, rep); c.needsUpdate = true; return c; };
  const m = new THREE.MeshStandardMaterial({
    map: clone(t.map), normalMap: clone(t.normalMap), roughnessMap: clone(t.roughnessMap), aoMap: clone(t.aoMap),
    color: opts.color ?? 0xffffff, roughness: opts.roughness ?? 1, metalness: opts.metalness ?? t.metalness,
    aoMapIntensity: 0.8,
  });
  const ns = opts.normalScale ?? 1;
  m.normalScale.set(ns, ns);
  if (opts.emissive) { m.emissive = new THREE.Color(opts.emissive); m.emissiveIntensity = opts.emissiveIntensity ?? 1; }
  return m;
}

/** Простой «покрашенный» материал без текстур (для мелких деталей). */
export function paint(color: THREE.ColorRepresentation, roughness = 0.8, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

/** Общие материалы мира, создаются один раз. */
let shared: ReturnType<typeof createShared> | null = null;
function createShared() {
  return {
    sand: pbr('sand'), darksand: pbr('darksand'), stone: pbr('stone'), concrete: pbr('concrete'), tiles: pbr('tiles'),
    // асфальт слегка блестит, как после дождя: отражает небо (окружение)
    asphalt: (() => { const m = pbr('asphalt', { roughness: 0.8 }); m.envMapIntensity = 1.6; patchPuddles(m); return m; })(), metal: pbr('metal'),
    wood: pbr('wood'), woodDark: pbr('wood', { color: '#8a7a6a' }),
    steel: pbr('steel'), steelDark: pbr('steel', { color: '#555' }),
    rock: pbr('rock'),
    oliveCrate: pbr('wood', { color: '#6f7a45' }),
    stripes: stripeMaterial(),
    roadPaint: new THREE.MeshStandardMaterial({ color: '#efd36a', roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }),
    darkInset: paint('#2a221a', 0.95),
    glass: new THREE.MeshPhysicalMaterial({ color: '#3a5260', roughness: 0.08, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05 }),
    gold: new THREE.MeshPhysicalMaterial({ color: '#ffc845', metalness: 1, roughness: 0.25, clearcoat: 0.6, emissive: '#7a4a00', emissiveIntensity: 0.6 }),
    canvasCloth: pbr('fabric', { color: '#8a7a55' }),
  };
}
export function mats(): ReturnType<typeof createShared> { return (shared ??= createShared()); }

/** Жёлто-чёрная предупреждающая полоса (канвас). */
function stripeMaterial(): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas'); c.width = 128; c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b1b1b'; g.fillRect(0, 0, 128, 32);
  g.fillStyle = '#e1b12c';
  for (let x = -32; x < 160; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 0); g.lineTo(x + 32, 0); g.lineTo(x + 16, 32); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(2, 1);
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
}

/** Материалы на заказ с кэшем по ключу (например, контейнеры разных цветов). */
const custom = new Map<string, THREE.Material>();
export function cached<T extends THREE.Material>(key: string, make: () => T): T {
  let m = custom.get(key) as T | undefined;
  if (!m) { m = make(); custom.set(key, m); }
  return m;
}
