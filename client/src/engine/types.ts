/**
 * Общие типы: настройки и карты (их подключает /shared/*.js как глобальные переменные)
 * и формат сообщений сервера.
 */

export interface WeaponDef {
  name: string; price: number; dmg: number; delay: number; spread: number; pellets: number;
  speed: number; life: number; speedMul: number; color: string;
}
export interface GearDef { name: string; price: number; desc: string }
export interface GameConfig {
  MATCH_SECONDS: number; RESULTS_SECONDS: number; RESPAWN_SECONDS: number; SPAWN_SHIELD: number;
  START_MONEY: number; BASE_HP: number; BASE_SPEED: number;
  REWARD: { coin: number; kill: number; matchPlayed: number; win: number };
  WEAPONS: Record<WeaponId, WeaponDef>;
  GEAR: Record<GearId, GearDef>;
  LOOT: { boxes: number; respawn: number; weapons: WeaponId[] };
}
export type WeaponId = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper';
export type GearId = 'helmet' | 'boots' | 'stabilizer' | 'medkit';

export type ObstacleType = 'wall' | 'crate' | 'house' | 'container' | 'machine' | 'fountain' | 'car';
export interface Obstacle { x: number; y: number; w: number; h: number; type: ObstacleType; color?: string }
export type FloorType = 'sand' | 'darksand' | 'stone' | 'concrete' | 'tiles' | 'asphalt' | 'metal';
export interface Floor { x: number; y: number; w: number; h: number; type: FloorType; stripes?: boolean }
export interface MapDef { name: string; desc: string; w: number; h: number; wallColor: string; floors: Floor[]; walls: Obstacle[]; spawns?: { t: number[]; ct: number[] } }

declare global {
  // eslint-disable-next-line no-var
  var CONFIG: GameConfig;
  // eslint-disable-next-line no-var
  var MAPS: Record<string, MapDef>;
  // eslint-disable-next-line no-var
  var MAP_ORDER: string[];
  // socket.io-клиент, который отдаёт сам игровой сервер
  // eslint-disable-next-line no-var
  var io: (url: string, opts?: Record<string, unknown>) => Socket;
}

/** Минимальный интерфейс socket.io-клиента, который нам нужен. */
export interface Socket {
  connected: boolean;
  id?: string;
  on(event: string, cb: (...args: any[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
}

export interface Profile { name: string; money: number; kills: number; deaths: number; matches: number; wins: number }
export interface Loadout { weapon: WeaponId; gear: GearId[] }
export interface MatchResult { name: string; kills: number; deaths: number; color: string; bot: boolean; team?: string | null; }
export interface MatchInfo {
  phase: 'play' | 'results'; endsAt: number; now: number; results: MatchResult[] | null;
  mode: string; map: string; nextMap: string; bots: number;
  /** 'dm' — все против всех, 'team' — Т против КТ */
  modeId: 'dm' | 'team'; nextMode: 'dm' | 'team';
  teams: { t: number; ct: number }; winTeam: 't' | 'ct' | 'draw' | null;
}
export interface NetPlayer {
  id: string; name: string; x: number; y: number; a: number; color: string; hp: number; mhp: number;
  alive: boolean; sh: boolean; w: WeaponId; k: number; d: number; bot: boolean; hit: boolean; rs: number; g: GearId[];
  /** команда в командном режиме: 't', 'ct' или '' */
  tm: string;
}
export interface NetBullet { x: number; y: number; a: number }
export interface NetCoin { id: string; x: number; y: number }
export interface NetBox { id: string; x: number; y: number; w: WeaponId }
export type NetEvent =
  | { t: 'shot'; w: WeaponId; x: number; y: number }
  | { t: 'hit'; x: number; y: number; p: string }
  | { t: 'death'; x: number; y: number }
  | { t: 'ric'; x: number; y: number }
  | { t: 'coin'; p: string }
  | { t: 'pickup'; x: number; y: number; p: string }
  | { t: 'kill'; p: string };
export interface NetState {
  t: number; endsAt: number; phase: 'play' | 'results';
  players: NetPlayer[]; bullets: NetBullet[]; coins: NetCoin[]; boxes: NetBox[];
  feed: string[]; online: number; events: NetEvent[];
  teams: { t: number; ct: number } | null;
}

/** Масштаб: 20 пикселей карты = 1 метр в 3D. */
export const PX = 1 / 20;
