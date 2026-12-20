/**
 * Интерфейс «Зомби-обороны»: номер волны, прочность баррикады, счёт убитых и монет,
 * выбор улучшения между волнами и экран конца забега.
 */
import type { ZState } from '../engine/types';
import { audio } from '../audio/Audio';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface ZHandlers { pick(i: number): void; retry(): void; menu(): void }

export class ZombieUI {
  private lastPhase = '';
  private lastWave = -1;
  private choicesKey = '';
  private lastBar = -1;

  constructor(private h: ZHandlers) {
    $('zCards').addEventListener('click', (e) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('[data-zi]');
      if (!c) return;
      audio.buy();
      $('zCards').classList.remove('show');
      this.h.pick(Number(c.dataset.zi));
    });
    $('zRetry').onclick = () => { $('zOver').classList.remove('show'); this.h.retry(); };
    $('zMenu').onclick = () => { $('zOver').classList.remove('show'); this.h.menu(); };
  }

  /** Включить/выключить оформление режима (прячет таймер, счёт команд и т.п.). */
  setActive(on: boolean): void {
    document.body.classList.toggle('zmode', on);
    if (!on) { $('zCards').classList.remove('show'); $('zOver').classList.remove('show'); }
  }

  reset(): void { this.lastPhase = ''; this.lastWave = -1; this.choicesKey = ''; this.lastBar = -1; $('zCards').classList.remove('show'); $('zOver').classList.remove('show'); }

  update(z: ZState, banner: (t: string, s: string) => void): void {
    $('zWave').textContent = z.wave ? `ВОЛНА ${z.wave}` : '';
    $('zLeft').textContent = z.phase === 'fight' ? `зомби: ${z.left}` : z.phase === 'ready' ? `через ${Math.ceil(z.readyIn / 1000)}…` : '';
    $('zKills').textContent = String(z.kills);
    $('zCoins').textContent = String(z.coins);
    const k = z.barMax ? z.bar / z.barMax : 0;
    if (z.bar !== this.lastBar) {
      $('zBarFill').style.width = `${Math.max(0, k * 100)}%`;
      $('zBarText').textContent = z.bar > 0 ? `${z.bar} / ${z.barMax}` : 'ПРОЛОМЛЕНА!';
      $('zBar').classList.toggle('low', k < 0.3);
      $('zBar').classList.toggle('broken', z.bar <= 0);
      if (this.lastBar > 0 && z.bar < this.lastBar - 2) { $('zBar').classList.remove('hit'); void $('zBar').offsetWidth; $('zBar').classList.add('hit'); }
      this.lastBar = z.bar;
    }
    if (z.wave !== this.lastWave && z.phase === 'ready') {
      this.lastWave = z.wave;
      const boss = z.wave % 5 === 0;
      banner(boss ? `ВОЛНА ${z.wave}: БОСС` : `ВОЛНА ${z.wave}`, boss ? 'Идёт Мясник. Держи баррикаду!' : 'Зомби идут!');
      audio.roundStart();
    }
    if (z.phase === 'choose') {
      const key = z.choices.map((c) => c.id).join(',') + z.wave;
      if (key !== this.choicesKey) {
        this.choicesKey = key;
        $('zCardsTitle').textContent = `Волна ${z.wave} отбита!`;
        $('zCardsList').innerHTML = z.choices.map((c, i) => `<button class="zcard" data-zi="${i}" data-sfx><i>${c.icon}</i><b>${c.title}</b><small>${c.lvl ? `уровень ${c.lvl} → ${c.lvl + 1}` : 'новое'}</small></button>`).join('');
        $('zCards').classList.add('show');
        audio.matchEnd(true);
      }
    }
    if (z.phase === 'over' && this.lastPhase !== 'over') {
      $('zOverWave').textContent = String(z.wave);
      $('zOverBest').textContent = String(Math.max(z.best, z.wave));
      $('zOverKills').textContent = String(z.kills);
      $('zOverCoins').textContent = String(z.coins);
      $('zOverTitle').textContent = z.bar <= 0 ? 'Баррикада пала' : 'Ты погиб';
      $('zOverRecord').hidden = !(z.wave > z.best - (z.best === z.wave ? 0 : 1) && z.wave >= z.best);
      setTimeout(() => $('zOver').classList.add('show'), 900);
      audio.matchEnd(false);
    }
    this.lastPhase = z.phase;
  }
}
