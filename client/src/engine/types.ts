/**
 * Общие типы: настройки и карты (их подключает /shared/*.js как глобальные переменные)
 * и формат сообщений сервера.
 */

export interface WeaponDef {
  name: string; price: number; dmg: number; delay: number; spread: number; pellets: number;
  speed: number; life: number; speedMul: number; color: string;
  /** патронов в магазине, запас, время перезарядки (с) */
  mag: number; reserve: number; reload: number;
}
export interface GearDef { name: string; price: number; desc: string }
export interface GameConfig {
  MATCH_SECONDS: number; RESULTS_SECONDS: number; RESPAWN_SECONDS: number; SPAWN_SHIELD: number;
  START_MONEY: number; BASE_HP: number; BASE_SPEED: number;
  REWARD: { coin: number; kill: number; matchPlayed: number; win: number };
  WEAPONS: Record<WeaponId, WeaponDef>;
  GEAR: Record<GearId, GearDef>;
  LOOT: { boxes: number; respawn: number; weapons: WeaponId[] };
  BOMB: { roundSeconds: number; freeze: number; timer: number; plant: number; defuse: number; winRounds: number; post: number; radius: number; roundWin: number; plantReward: number };
}
export type WeaponId = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper';
export type GearId = 'helmet' | 'boots' | 'stabilizer' | 'medkit';

export type ObstacleType = 'wall' | 'crate' | 'house' | 'container' | 'machine' | 'fountain' | 'car'
  | 'tree' | 'palm' | 'rock' | 'iceblock' | 'ruin' | 'module' | 'antenna' | 'desk' | 'cabinet' | 'void';
export interface Obstacle { x: number; y: number; w: number; h: number; type: ObstacleType; color?: string }
export type FloorType = 'sand' | 'darksand' | 'stone' | 'concrete' | 'tiles' | 'asphalt' | 'metal'
  | 'grass' | 'mud' | 'snow' | 'ice' | 'regolith' | 'marsdust' | 'office' | 'carpet';
export interface Floor { x: number; y: number; w: number; h: number; type: FloorType; stripes?: boolean }
export interface MapDef { name: string; desc: string; w: number; h: number; wallColor: string; floors: Floor[]; walls: Obstacle[]; spawns?: { t: number[]; ct: number[] }; sites?: Record<string, number[]>;
  /** случайные карты: тема, ключ пресета света/звука, закрытое помещение (камера от первого лица), лестницы */
  theme?: string; themeLabel?: string; preset?: string; indoor?: boolean; generated?: boolean;
  portals?: { x: number; y: number; tx: number; ty: number; label: string }[] }

declare global {
  // eslint-disable-next-line no-var
  var CONFIG: GameConfig;
  // eslint-disable-next-line no-var
  var MAPS: Record<string, MapDef>;
  // eslint-disable-next-line no-var
  var MAP_ORDER: string[];
  /** генератор случайных карт (shared/mapgen.js) */
  function generateMap(id: string): MapDef | null;
  // eslint-disable-next-line no-var
  var MAP_THEMES: Record<string, { label: string }>;
  // eslint-disable-next-line no-var
  var THEME_IDS: string[];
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

export interface Profile { name: string; money: number; kills: number; deaths: number; matches: number; wins: number; zbest?: number }
export interface Loadout { weapon: WeaponId; gear: GearId[] }
export interface MatchResult { name: string; kills: number; deaths: number; color: string; bot: boolean; team?: string | null; }
export interface MatchInfo {
  phase: 'play' | 'results'; endsAt: number; now: number; results: MatchResult[] | null;
  mode: string; map: string; nextMap: string; bots: number;
  /** 'dm' — все против всех, 'team' — Т против КТ, 'bomb' — закладка бомбы по раундам */
  modeId: 'dm' | 'team' | 'bomb' | 'zombie'; nextMode: 'dm' | 'team' | 'bomb' | 'zombie';
  /** «Зомби-оборона»: карта улицы приходит вместе с матчем */
  zmap?: MapDef;
  /** точки закладки A/B (только в «Бомбе») и сколько раундов нужно для победы */
  sites?: Record<string, number[]> | null; winRounds?: number;
  teams: { t: number; ct: number }; winTeam: 't' | 'ct' | 'draw' | null;
}
export interface NetPlayer {
  id: string; name: string; x: number; y: number; a: number; color: string;
  /** куда смотрит тело (направление взгляда игрока); a — куда направлено оружие */
  v?: number; hp: number; mhp: number;
  /** «Зомби-оборона»: вид зомби и масштаб модели */
  zk?: string; s?: number;
  alive: boolean; sh: boolean; w: WeaponId; k: number; d: number; bot: boolean; hit: boolean; rs: number; g: GearId[];
  /** команда в командном режиме: 't', 'ct' или '' */
  tm: string;
  /** патроны: в магазине, в запасе, прогресс перезарядки 0..1 (0 — не перезаряжается) */
  am?: number; rv?: number; rl?: number;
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
  | { t: 'kill'; p: string }
  | { t: 'portal'; p: string; x: number; y: number }
  | { t: 'reload'; p: string; x: number; y: number }
  | { t: 'zwave'; n: number; boss: boolean } | { t: 'zclear'; n: number; bonus: number } | { t: 'zup'; id: string } | { t: 'zover'; n: number }
  | { t: 'zbar'; x: number; y: number } | { t: 'zbreak' } | { t: 'zboom'; x: number; y: number; r: number }
  | { t: 'round'; n: number } | { t: 'go' } | { t: 'drop' } | { t: 'pickupBomb'; p: string }
  | { t: 'planting' | 'defusing'; x: number; y: number }
  | { t: 'plant'; x: number; y: number; site: string } | { t: 'defuse'; x: number; y: number } | { t: 'boom'; x: number; y: number }
  | { t: 'roundEnd'; w: 't' | 'ct'; r: 'boom' | 'defuse' | 'elim' | 'time' };
/** Бомба: s — состояние, c — кто несёт, a — кто сейчас закладывает/разминирует, pr — прогресс 0..1, ex — когда взорвётся */
export interface NetBomb { s: 'none' | 'carried' | 'dropped' | 'planted' | 'defused' | 'exploded'; x: number; y: number; c: string | null; site: string | null; a: string | null; pr: number; ex: number }
export interface NetRound { n: number; ph: 'freeze' | 'live' | 'post'; w: 't' | 'ct' | null; r: string | null; site: string }
export interface NetState {
  t: number; endsAt: number; phase: 'play' | 'results';
  players: NetPlayer[]; bullets: NetBullet[]; coins: NetCoin[]; boxes: NetBox[];
  feed: string[]; online: number; events: NetEvent[];
  teams: { t: number; ct: number } | null;
  bomb?: NetBomb | null; round?: NetRound | null;
  zw?: ZState;
}
export interface ZChoice { id: string; title: string; icon: string; lvl: number }
export interface ZState { wave: number; phase: 'idle' | 'ready' | 'fight' | 'choose' | 'over'; left: number; bar: number; barMax: number; kills: number; coins: number; choices: ZChoice[]; readyIn: number; barY: number; best: number; ups: Record<string, number> }

/** Масштаб: 20 пикселей карты = 1 метр в 3D. */
export const PX = 1 / 20;
