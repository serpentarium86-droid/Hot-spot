/**
 * Точка входа: шрифты и стили → запекание процедурных текстур (с прогрессом) → игра.
 */
import '@fontsource/russo-one/400.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/800.css';
import './ui/styles.css';
import { bakeAll } from './assets/Textures';
import { loadQuality } from './engine/Quality';
import { Game } from './engine/Game';

const bar = document.getElementById('loadBar') as HTMLElement;
const text = document.getElementById('loadText') as HTMLElement;
const progress = (k: number, t: string): void => { bar.style.width = `${Math.round(k * 100)}%`; text.textContent = t; };

async function boot(): Promise<void> {
  if (!window.CONFIG || !window.MAPS) {
    progress(0, 'Не загрузились настройки игры (/shared). Запусти сервер: npm start');
    return;
  }
  // размер текстур зависит от качества: телефонам хватает 256², компьютерам — 512²
  const q = loadQuality().preset;
  const size = q.name === 'low' ? 128 : q.name === 'medium' ? 256 : 512;
  await bakeAll(size, (k) => progress(k * 0.75, `Рисую текстуры… ${Math.round(k * 100)}%`));
  progress(0.8, 'Строю карту…');
  await new Promise((r) => setTimeout(r, 30)); // дать браузеру перерисовать полосу
  const game = new Game(document.getElementById('view') as HTMLElement);
  // ?debug в адресе — доступ к игре из консоли браузера (для отладки)
  if (new URLSearchParams(location.search).has('debug')) (window as unknown as { game: Game }).game = game;
  await game.start();
}

boot().catch((e: unknown) => {
  console.error(e);
  progress(1, 'Ошибка запуска: ' + (e instanceof Error ? e.message : String(e)));
});
