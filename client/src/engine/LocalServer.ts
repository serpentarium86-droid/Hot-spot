/**
 * Одиночная игра без сервера: игровое ядро (shared/game-core.js) запускается прямо на телефоне,
 * а клиент общается с ним через «сокет» в памяти — с тем же протоколом, что и по сети.
 * Сообщения копируются через JSON и доставляются асинхронно, как настоящие сетевые.
 */
import type { Socket } from './types';

type Fn = (...args: any[]) => void;
interface CoreIO { on(ev: 'connection', fn: (s: ServerSide) => void): void; emit(ev: string, data?: unknown): void; to(id: string): { emit(ev: string, data?: unknown): void } }
interface ServerSide { id: string; on(ev: string, fn: Fn): void; emit(ev: string, data?: unknown): void }
type CreateGame = (o: Record<string, unknown>) => { players: Record<string, unknown>; stop(): void };

const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const later = (f: () => void): void => { setTimeout(f, 0); };

class Pipe {
  private h: Record<string, Fn[]> = {};
  on(ev: string, fn: Fn): void { (this.h[ev] ||= []).push(fn); }
  fire(ev: string, args: unknown[]): void {
    const list = this.h[ev];
    if (!list) return;
    const a = args.map(copy);
    later(() => { for (const f of list) f(...a); });
  }
}

const PROFILES_KEY = 'offlineProfiles';

/** Выбран режим «Зомби-оборона» (переключается в меню, работает только без сервера). */
export function isZombieMode(): boolean { return localStorage.getItem('zmode') !== '0' && (localStorage.getItem('zmode') === '1' || isNativeApp()); }
const isNativeApp = (): boolean => !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

let started: { connect(): Socket } | null = null;

/** Запускает ядро один раз и возвращает функцию подключения клиента. */
function boot(): { connect(): Socket } {
  if (started) return started;
  const w = window as unknown as { createGame?: CreateGame; createZombieGame?: CreateGame };
  // «Зомби-оборона» — своё ядро (shared/zombie-core.js), остальные режимы — общее с сервером
  const createGame = isZombieMode() ? w.createZombieGame : w.createGame;
  if (!createGame) throw new Error('нет ядра игры в shared/');
  const clients = new Map<string, Pipe>();   // то, что слушает клиент
  let onConn: ((s: ServerSide) => void) | null = null;
  const io: CoreIO = {
    on: (_ev, fn) => { onConn = fn; },
    emit: (ev, data) => { for (const c of clients.values()) c.fire(ev, [data]); },
    to: (id) => ({ emit: (ev, data) => clients.get(id)?.fire(ev, [data]) }),
  };
  let profiles: Record<string, unknown> = {};
  try { profiles = JSON.parse(localStorage.getItem(PROFILES_KEY) || '{}'); } catch { profiles = {}; }
  let t = 0;
  const saveProfiles = (): void => { clearTimeout(t); t = window.setTimeout(() => localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles)), 500); };
  addEventListener('pagehide', () => localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles)));
  const core = createGame({ io, config: CONFIG, maps: { MAPS, MAP_ORDER }, mapgen: { generateMap, randomMapId: (window as unknown as { randomMapId: unknown }).randomMapId }, profiles, saveProfiles, env: {} });
  if (new URLSearchParams(location.search).has('debug')) (window as unknown as { core: unknown }).core = core;   // для отладки из консоли

  let n = 0;
  started = {
    connect(): Socket {
      const id = `local${++n}`;
      const toClient = new Pipe();
      const toServer = new Pipe();
      clients.set(id, toClient);
      const serverSide: ServerSide = { id, on: (ev, fn) => toServer.on(ev, fn), emit: (ev, data) => toClient.fire(ev, [data]) };
      const sock: Socket = {
        connected: false,
        id,
        on: (ev, fn) => toClient.on(ev, fn),
        emit: (ev, ...args) => toServer.fire(ev, args),
      };
      later(() => { onConn?.(serverSide); sock.connected = true; toClient.fire('connect', []); });
      return sock;
    },
  };
  return started;
}

export function connectLocal(): Socket { return boot().connect(); }
