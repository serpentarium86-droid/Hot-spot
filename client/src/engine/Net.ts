import { getServer, isOffline } from './ServerUrl';
import { connectLocal } from './LocalServer';
import type { Loadout, MatchInfo, NetState, Profile, Socket } from './types';

type Handlers = {
  welcome: (d: { id: string; token: string; profile: Profile; loadout: Loadout; match: MatchInfo }) => void;
  profile: (p: Profile) => void;
  loadout: (l: Loadout) => void;
  match: (m: MatchInfo) => void;
  state: (s: NetState) => void;
  toast: (t: string) => void;
  status: (text: string) => void;
};

/** Подключение к игровому серверу. Библиотеку socket.io берём у самого сервера. */
export class Net {
  socket: Socket | null = null;
  clockOffset = 0;
  readonly server: string;
  readonly offline: boolean;

  constructor(private h: Handlers) {
    this.offline = isOffline();
    this.server = getServer();
  }

  /** Одиночная игра — ядро прямо в приложении; иначе загружает /socket.io/socket.io.js с сервера и подключается. */
  connect(): Promise<void> {
    if (this.offline) {
      try { this.wire(connectLocal()); } catch (e) { this.h.status('Не удалось запустить одиночную игру'); return Promise.reject(e); }
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      if (!this.server) { this.h.status('Укажи адрес сервера в настройках'); reject(new Error('no server')); return; }
      const lib = document.createElement('script');
      lib.src = this.server.replace(/\/$/, '') + '/socket.io/socket.io.js';
      lib.onerror = () => { this.h.status('Сервер недоступен'); reject(new Error('socket.io load failed')); };
      lib.onload = () => { this.wire(window.io(this.server, { transports: ['websocket', 'polling'] })); resolve(); };
      document.head.appendChild(lib);
    });
  }

  private get tokenKey(): string { return this.offline ? 'offlineToken' : 'token'; }

  private wire(s: Socket): void {
    this.socket = s;
    s.on('connect', () => {
      this.h.status('');
      s.emit('hello', { token: localStorage.getItem(this.tokenKey), name: localStorage.getItem('name') || '' });
    });
    s.on('disconnect', () => this.h.status('Соединение потеряно, переподключаюсь…'));
    s.on('connect_error', () => this.h.status('Не удаётся подключиться к серверу'));
    s.on('welcome', (d) => { localStorage.setItem(this.tokenKey, d.token); this.clockOffset = d.match.now - Date.now(); this.h.welcome(d); });
    s.on('profile', this.h.profile);
    s.on('loadout', this.h.loadout);
    s.on('match', (m: MatchInfo) => { this.clockOffset = m.now - Date.now(); this.h.match(m); });
    s.on('state', (st: NetState) => { this.clockOffset = st.t - Date.now(); this.h.state(st); });
    s.on('toast', this.h.toast);
  }

  serverNow(): number { return Date.now() + this.clockOffset; }
  emit(ev: string, ...args: unknown[]): void { this.socket?.emit(ev, ...args); }
  rename(name: string): void { this.emit('hello', { token: localStorage.getItem(this.tokenKey), name }); }
}
