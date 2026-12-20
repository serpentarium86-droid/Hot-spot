/**
 * Адрес игрового сервера.
 * В браузере игра открыта с самого сервера, поэтому адрес = location.origin.
 * В приложении (APK) клиент лежит внутри телефона, а сервер — где-то в интернете:
 * адрес берём из настроек (localStorage 'server') или из сборки (VITE_GAME_SERVER).
 */
type CapWindow = Window & { Capacitor?: { isNativePlatform?: () => boolean } };

export function isNative(): boolean {
  return !!(window as CapWindow).Capacitor?.isNativePlatform?.();
}

const BUILT_IN: string = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GAME_SERVER || '').trim();

/** Нормализует адрес: добавляет https://, убирает хвостовой слэш. */
export function normalizeServer(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = (/^(localhost|\d+\.\d+\.\d+\.\d+)(:\d+)?/.test(s) ? 'http://' : 'https://') + s;
  return s.replace(/\/+$/, '');
}

export function getServer(): string {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return normalizeServer(q);
  if (!isNative()) return location.origin;
  return normalizeServer(localStorage.getItem('server') || BUILT_IN);
}

export function setServer(url: string): void {
  const s = normalizeServer(url);
  if (s) localStorage.setItem('server', s); else localStorage.removeItem('server');
}

/**
 * Одиночная игра (без сервера и интернета): ядро игры работает прямо в приложении.
 * В APK — по умолчанию; в браузере — если открыть с ?offline или выбрать в настройках.
 */
export function isOffline(): boolean {
  const q = new URLSearchParams(location.search);
  if (q.has('offline')) return true;
  if (q.get('server')) return false;
  const m = localStorage.getItem('netMode');
  if (m === 'offline') return true;
  if (m === 'online') return false;
  return isNative();
}

export function setNetMode(m: 'offline' | 'online'): void { localStorage.setItem('netMode', m); }

/** Префикс для файлов, которые раздаёт сервер (свои иконки и т.п.). */
export function serverAsset(path: string): string {
  return isNative() && !isOffline() ? `${getServer()}/${path}` : path;
}
