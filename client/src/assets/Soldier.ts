import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr, paint } from './Materials';

/**
 * Процедурный боец: скелет из 17 костей, скин-меш из примитивов (жёсткая привязка частей к костям),
 * набор анимаций (idle / walk / run / aim / fire / jump / death) для AnimationMixer.
 * Персонаж смотрит в +Z, «право» персонажа — это -X.
 */

export const BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head',
  'upperArm.R', 'foreArm.R', 'hand.R', 'upperArm.L', 'foreArm.L', 'hand.L',
  'thigh.R', 'shin.R', 'foot.R', 'thigh.L', 'shin.L', 'foot.L'] as const;
export type BoneName = typeof BONES[number];

const PARENT: Record<BoneName, BoneName | null> = {
  root: null, hips: 'root', spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  'upperArm.R': 'chest', 'foreArm.R': 'upperArm.R', 'hand.R': 'foreArm.R',
  'upperArm.L': 'chest', 'foreArm.L': 'upperArm.L', 'hand.L': 'foreArm.L',
  'thigh.R': 'hips', 'shin.R': 'thigh.R', 'foot.R': 'shin.R',
  'thigh.L': 'hips', 'shin.L': 'thigh.L', 'foot.L': 'shin.L',
};
const OFFSET: Record<BoneName, [number, number, number]> = {
  root: [0, 0, 0], hips: [0, 0.92, 0], spine: [0, 0.12, 0], chest: [0, 0.2, 0], neck: [0, 0.24, 0], head: [0, 0.07, 0],
  'upperArm.R': [-0.23, 0.15, 0], 'foreArm.R': [0, -0.27, 0], 'hand.R': [0, -0.25, 0],
  'upperArm.L': [0.23, 0.15, 0], 'foreArm.L': [0, -0.27, 0], 'hand.L': [0, -0.25, 0],
  'thigh.R': [-0.1, -0.04, 0], 'shin.R': [0, -0.42, 0], 'foot.R': [0, -0.4, 0],
  'thigh.L': [0.1, -0.04, 0], 'shin.L': [0, -0.42, 0], 'foot.L': [0, -0.4, 0],
};

type Slot = 'uniform' | 'pants' | 'vest' | 'skin' | 'dark' | 'gear';
const SLOTS: Slot[] = ['uniform', 'pants', 'vest', 'skin', 'dark', 'gear'];

export interface SoldierRig {
  mesh: THREE.SkinnedMesh;
  bones: Record<BoneName, THREE.Bone>;
  materials: Record<Slot, THREE.MeshStandardMaterial>;
  clips: Record<'idle' | 'walk' | 'run' | 'aim' | 'fire' | 'jump' | 'death', THREE.AnimationClip>;
}

let template: { geometry: THREE.BufferGeometry; clips: SoldierRig['clips'] } | null = null;

function buildBones(): Record<BoneName, THREE.Bone> {
  const bones = {} as Record<BoneName, THREE.Bone>;
  for (const n of BONES) { const b = new THREE.Bone(); b.name = n; b.position.set(...OFFSET[n]); bones[n] = b; }
  for (const n of BONES) { const p = PARENT[n]; if (p) bones[p].add(bones[n]); }
  bones.root.updateMatrixWorld(true);
  return bones;
}

/** Геометрия всего тела в позе покоя + атрибуты skinIndex/skinWeight. */
function buildGeometry(bones: Record<BoneName, THREE.Bone>): THREE.BufferGeometry {
  const parts: Record<Slot, THREE.BufferGeometry[]> = { uniform: [], pants: [], vest: [], skin: [], dark: [], gear: [] };
  const wp = (b: BoneName): THREE.Vector3 => bones[b].getWorldPosition(new THREE.Vector3());
  const add = (slot: Slot, bone: BoneName, g: THREE.BufferGeometry, local: THREE.Matrix4): void => {
    g.applyMatrix4(local);
    g.applyMatrix4(new THREE.Matrix4().makeTranslation(wp(bone)));
    for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(a)) g.deleteAttribute(a);
    const n = g.attributes.position.count, idx = BONES.indexOf(bone);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? idx : 0)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    parts[slot].push(g.index ? g.toNonIndexed() : g);
  };
  const T = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  const box = (w: number, h: number, d: number, r = 0.04): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 2, r);
  const cap = (r: number, l: number): THREE.BufferGeometry => new THREE.CapsuleGeometry(r, l, 4, 10);
  const sph = (r: number): THREE.BufferGeometry => new THREE.SphereGeometry(r, 14, 10);

  // голова и шея
  add('skin', 'head', sph(0.135), T(0, 0.11, 0.01));
  add('skin', 'head', box(0.05, 0.05, 0.05, 0.02), T(0, 0.1, 0.14));          // нос
  add('dark', 'head', box(0.2, 0.05, 0.04, 0.02), T(0, 0.15, 0.115));          // очки
  add('uniform', 'head', new THREE.SphereGeometry(0.145, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), T(0, 0.13, -0.01)); // кепка
  add('uniform', 'head', box(0.18, 0.02, 0.1, 0.01), T(0, 0.14, 0.14, 0.15));  // козырёк
  add('skin', 'neck', new THREE.CylinderGeometry(0.06, 0.07, 0.1, 10), T(0, 0.02, 0));
  // торс, жилет, разгрузка, рюкзак
  add('uniform', 'chest', box(0.38, 0.44, 0.22, 0.08), T(0, 0.04, 0));
  add('vest', 'chest', box(0.42, 0.34, 0.27, 0.06), T(0, 0.02, 0));
  for (const x of [-0.12, 0, 0.12]) add('gear', 'chest', box(0.1, 0.11, 0.06, 0.02), T(x, -0.04, 0.15)); // подсумки
  add('gear', 'chest', box(0.3, 0.32, 0.14, 0.04), T(0, 0.02, -0.19));          // рюкзак
  add('dark', 'chest', box(0.2, 0.04, 0.05, 0.015), T(0, 0.12, -0.27));
  add('pants', 'spine', box(0.34, 0.2, 0.2, 0.06), T(0, 0.02, 0));
  add('dark', 'hips', box(0.36, 0.06, 0.22, 0.02), T(0, 0.02, 0));               // ремень
  add('pants', 'hips', box(0.34, 0.16, 0.2, 0.06), T(0, -0.05, 0));
  // руки
  for (const s of ['R', 'L'] as const) {
    add('uniform', `upperArm.${s}`, cap(0.068, 0.18), T(0, -0.13, 0));
    add('vest', `upperArm.${s}`, box(0.15, 0.1, 0.15, 0.04), T(0, -0.02, 0));    // наплечник
    add('uniform', `foreArm.${s}`, cap(0.058, 0.16), T(0, -0.12, 0));
    add('dark', `hand.${s}`, box(0.09, 0.11, 0.07, 0.03), T(0, -0.04, 0.01));   // перчатка
  }
  // ноги
  for (const s of ['R', 'L'] as const) {
    add('pants', `thigh.${s}`, cap(0.088, 0.28), T(0, -0.2, 0));
    add('pants', `shin.${s}`, cap(0.075, 0.26), T(0, -0.19, 0));
    add('dark', `shin.${s}`, box(0.12, 0.12, 0.06, 0.03), T(0, -0.02, 0.07));   // наколенник
    add('dark', `foot.${s}`, box(0.13, 0.11, 0.27, 0.04), T(0, -0.02, 0.05));   // ботинок
  }
  const perSlot = SLOTS.map((s) => mergeGeometries(parts[s], false)!);
  const g = mergeGeometries(perSlot, true)!;   // группы = слоты материалов
  g.computeBoundingSphere();
  return g;
}

// ---------- Анимации ----------
const E = (x = 0, y = 0, z = 0): number[] => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)).toArray();
function qTrack(bone: BoneName, times: number[], eulers: [number, number, number][]): THREE.QuaternionKeyframeTrack {
  return new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, eulers.flatMap((e) => E(...e)));
}
function pTrack(bone: BoneName, times: number[], ys: number[]): THREE.VectorKeyframeTrack {
  const [x, , z] = OFFSET[bone];
  return new THREE.VectorKeyframeTrack(`${bone}.position`, times, ys.flatMap((y) => [x, y, z]));
}
/** Шаговый цикл ног: amp — размах бедра, knee — сгиб колена, bob — подпрыгивание таза, lean — наклон. */
function gait(name: string, period: number, amp: number, knee: number, bob: number, lean: number): THREE.AnimationClip {
  const t = [0, 0.25, 0.5, 0.75, 1].map((k) => k * period);
  const hipY = OFFSET.hips[1];
  return new THREE.AnimationClip(name, period, [
    qTrack('thigh.L', t, [[amp, 0, 0], [0, 0, 0], [-amp, 0, 0], [0, 0, 0], [amp, 0, 0]]),
    qTrack('thigh.R', t, [[-amp, 0, 0], [0, 0, 0], [amp, 0, 0], [0, 0, 0], [-amp, 0, 0]]),
    qTrack('shin.L', t, [[-knee * 0.2, 0, 0], [-knee, 0, 0], [-knee * 0.1, 0, 0], [-knee * 0.3, 0, 0], [-knee * 0.2, 0, 0]]),
    qTrack('shin.R', t, [[-knee * 0.1, 0, 0], [-knee * 0.3, 0, 0], [-knee * 0.2, 0, 0], [-knee, 0, 0], [-knee * 0.1, 0, 0]]),
    qTrack('foot.L', t, [[-0.2, 0, 0], [0.3, 0, 0], [0.1, 0, 0], [0, 0, 0], [-0.2, 0, 0]]),
    qTrack('foot.R', t, [[0.1, 0, 0], [0, 0, 0], [-0.2, 0, 0], [0.3, 0, 0], [0.1, 0, 0]]),
    qTrack('spine', t, [[lean, 0.08, 0], [lean, 0, 0], [lean, -0.08, 0], [lean, 0, 0], [lean, 0.08, 0]]),
    pTrack('hips', t, [hipY - bob, hipY + bob, hipY - bob, hipY + bob, hipY - bob]),
  ]);
}

function buildClips(): SoldierRig['clips'] {
  const hipY = OFFSET.hips[1];
  const idle = new THREE.AnimationClip('idle', 2.4, [
    qTrack('chest', [0, 1.2, 2.4], [[0, 0, 0], [-0.04, 0, 0], [0, 0, 0]]),
    qTrack('head', [0, 1.2, 2.4], [[0, 0.05, 0], [0.03, -0.05, 0], [0, 0.05, 0]]),
    qTrack('thigh.L', [0, 2.4], [[0, 0, 0.04], [0, 0, 0.04]]), qTrack('thigh.R', [0, 2.4], [[0, 0, -0.04], [0, 0, -0.04]]),
    qTrack('shin.L', [0, 2.4], [[-0.05, 0, 0], [-0.05, 0, 0]]), qTrack('shin.R', [0, 2.4], [[-0.05, 0, 0], [-0.05, 0, 0]]),
    qTrack('foot.L', [0, 2.4], [[0, 0, 0], [0, 0, 0]]), qTrack('foot.R', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
    qTrack('spine', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
    pTrack('hips', [0, 1.2, 2.4], [hipY, hipY - 0.012, hipY]),
  ]);
  const walk = gait('walk', 0.9, 0.55, 0.7, 0.025, 0.04);
  const run = gait('run', 0.58, 0.85, 1.25, 0.05, 0.2);
  // Верхняя часть: оружие у плеча, двумя руками
  const aim = new THREE.AnimationClip('aim', 1.6, [
    qTrack('upperArm.R', [0, 0.8, 1.6], [[-1.35, 0, 0.18], [-1.32, 0, 0.18], [-1.35, 0, 0.18]]),
    qTrack('foreArm.R', [0, 1.6], [[-0.35, 0, 0], [-0.35, 0, 0]]),
    qTrack('hand.R', [0, 1.6], [[0.1, 0, 0], [0.1, 0, 0]]),
    qTrack('upperArm.L', [0, 0.8, 1.6], [[-1.25, -0.25, -0.55], [-1.22, -0.25, -0.55], [-1.25, -0.25, -0.55]]),
    qTrack('foreArm.L', [0, 1.6], [[-0.6, 0, 0.35], [-0.6, 0, 0.35]]),
    qTrack('hand.L', [0, 1.6], [[0, 0, 0], [0, 0, 0]]),
    qTrack('neck', [0, 1.6], [[0.05, 0, 0], [0.05, 0, 0]]),
  ]);
  // Отдача: аддитивный клип, начинается и заканчивается «нулём»
  const fireAbs = new THREE.AnimationClip('fire', 0.18, [
    qTrack('chest', [0, 0.04, 0.18], [[0, 0, 0], [-0.14, 0, 0], [0, 0, 0]]),
    qTrack('upperArm.R', [0, 0.04, 0.18], [[0, 0, 0], [0.22, 0, 0], [0, 0, 0]]),
    qTrack('upperArm.L', [0, 0.04, 0.18], [[0, 0, 0], [0.18, 0, 0], [0, 0, 0]]),
  ]);
  const fire = THREE.AnimationUtils.makeClipAdditive(fireAbs.clone(), 0);
  const jump = new THREE.AnimationClip('jump', 0.8, [
    pTrack('hips', [0, 0.15, 0.4, 0.65, 0.8], [hipY, hipY - 0.2, hipY + 0.35, hipY - 0.12, hipY]),
    qTrack('thigh.L', [0, 0.15, 0.4, 0.65, 0.8], [[0, 0, 0], [0.7, 0, 0], [0.9, 0, 0], [0.6, 0, 0], [0, 0, 0]]),
    qTrack('thigh.R', [0, 0.15, 0.4, 0.65, 0.8], [[0, 0, 0], [0.7, 0, 0], [0.3, 0, 0], [0.6, 0, 0], [0, 0, 0]]),
    qTrack('shin.L', [0, 0.15, 0.4, 0.65, 0.8], [[0, 0, 0], [-1.3, 0, 0], [-1.6, 0, 0], [-1.1, 0, 0], [0, 0, 0]]),
    qTrack('shin.R', [0, 0.15, 0.4, 0.65, 0.8], [[0, 0, 0], [-1.3, 0, 0], [-0.6, 0, 0], [-1.1, 0, 0], [0, 0, 0]]),
    qTrack('spine', [0, 0.15, 0.4, 0.8], [[0, 0, 0], [0.35, 0, 0], [-0.1, 0, 0], [0, 0, 0]]),
  ]);
  const death = new THREE.AnimationClip('death', 0.9, [
    pTrack('hips', [0, 0.3, 0.6, 0.9], [hipY, hipY - 0.15, 0.3, 0.2]),
    qTrack('hips', [0, 0.3, 0.6, 0.9], [[0, 0, 0], [-0.3, 0.2, 0], [-1.2, 0.3, 0.1], [-1.45, 0.3, 0.1]]),
    qTrack('chest', [0, 0.3, 0.9], [[0, 0, 0], [-0.4, 0, 0.1], [-0.2, 0, 0.2]]),
    qTrack('head', [0, 0.5, 0.9], [[0, 0, 0], [-0.5, 0.3, 0], [-0.2, 0.6, 0]]),
    qTrack('upperArm.R', [0, 0.4, 0.9], [[-1.3, 0, 0.2], [-2.4, 0, 0.6], [-2.8, 0, 0.9]]),
    qTrack('upperArm.L', [0, 0.4, 0.9], [[-1.2, -0.2, -0.5], [-2.2, 0, -0.8], [-2.9, 0, -1.0]]),
    qTrack('thigh.L', [0, 0.5, 0.9], [[0, 0, 0], [0.9, 0, 0.2], [0.4, 0, 0.3]]),
    qTrack('thigh.R', [0, 0.5, 0.9], [[0, 0, 0], [0.5, 0, -0.1], [0.9, 0, -0.3]]),
    qTrack('shin.L', [0, 0.5, 0.9], [[0, 0, 0], [-1.0, 0, 0], [-0.3, 0, 0]]),
    qTrack('shin.R', [0, 0.5, 0.9], [[0, 0, 0], [-0.4, 0, 0], [-0.8, 0, 0]]),
  ]);
  return { idle, walk, run, aim, fire, jump, death };
}

/** Новый экземпляр бойца (геометрия и клипы общие, материалы и кости — свои). */
export function createSoldier(color: THREE.ColorRepresentation): SoldierRig {
  const bones = buildBones();
  if (!template) template = { geometry: buildGeometry(bones), clips: buildClips() };
  const base = new THREE.Color(color);
  const materials: SoldierRig['materials'] = {
    uniform: pbr('fabric', { color: base }),
    pants: pbr('fabric', { color: base.clone().multiplyScalar(0.55) }),
    vest: pbr('fabric', { color: '#5b6236' }),
    skin: paint('#d9a77f', 0.7),
    dark: paint('#2a2622', 0.85),
    gear: pbr('fabric', { color: '#4a4f2c' }),
  };
  const mesh = new THREE.SkinnedMesh(template.geometry, SLOTS.map((s) => materials[s]));
  mesh.add(bones.root);
  mesh.bind(new THREE.Skeleton(BONES.map((n) => bones[n])));
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.frustumCulled = false; // кости двигают вершины за пределы bounding sphere
  return { mesh, bones, materials, clips: template.clips };
}
