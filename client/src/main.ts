/**
 * Точка входа: шрифты и стили → запекание процедурных текстур (с прогрессом) → игра.
 */
import '@fontsource/russo-one/400.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/800.css';
import './ui/styles.css';
import { bakeAll, tex, TEXTURE_NAMES } from './assets/Textures';
import { GEAR_ICONS, WEAPON_ICONS } from './ui/icons';
import { loadQuality } from './engine/Quality';
import { Game } from './engine/Game';
import { preloadSkies } from './render/Environment';

const bar = document.getElementById('loadBar') as HTMLElement;
const text = document.getElementById('loadText') as HTMLElement;
const progress = (k: number, t: string): void => { bar.style.width = `${Math.round(k * 100)}%`; text.textContent = t; };

async function boot(): Promise<void> {
  if (!window.CONFIG || !window.MAPS) {
    progress(0, 'Не загрузились настройки игры (/shared). Запусти сервер: npm start');
    return;
  }
  // размер текстур зависит от качества: телефонам хватает 256², компьютерам — 512²
  preloadSkies();
  const q = loadQuality().preset;
  const size = q.name === 'low' ? 128 : q.name === 'medium' ? 256 : 512;
  // фото-текстуры (1K): на слабых пресетах уменьшаем до 512², чтобы влезть в видеопамять телефона
  const photoSize = q.name === 'low' || q.name === 'medium' ? 512 : 1024;
  await bakeAll(size, photoSize, (k) => progress(k * 0.75, `Загружаю текстуры… ${Math.round(k * 100)}%`));
  progress(0.8, 'Строю карту…');
  await new Promise((r) => setTimeout(r, 30)); // дать браузеру перерисовать полосу
  const game = new Game(document.getElementById('view') as HTMLElement);
  // ?debug в адресе — доступ к игре из консоли браузера (для отладки)
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window as object, { game, debugAssets: { tex, TEXTURE_NAMES, WEAPON_ICONS, GEAR_ICONS } });
  await game.start();
}

boot().catch((e: unknown) => {
  console.error(e);
  progress(1, 'Ошибка запуска: ' + (e instanceof Error ? e.message : String(e)));
});
