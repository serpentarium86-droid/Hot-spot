/** Пресеты качества графики. Auto стартует с Medium/High и снижает качество, если FPS проседает. */
export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  name: QualityName;
  label: string;
  pixelRatio: number;      // множитель devicePixelRatio (ограничен сверху)
  shadows: boolean;
  shadowMapSize: number;
  ao: boolean;             // ambient occlusion (GTAO)
  bloom: boolean;
  smaa: boolean;
  grass: number;           // сколько травинок на 100 м²
  particles: number;       // лимит частиц
  pointLights: boolean;    // практичные огни (лампы)
  outline: boolean;        // контур персонажей
  chromatic: boolean;
}

export const QUALITY: Record<QualityName, QualityPreset> = {
  low:    { name: 'low',    label: 'Низкое',   pixelRatio: 0.75, shadows: false, shadowMapSize: 512,  ao: false, bloom: false, smaa: false, grass: 0,  particles: 300,  pointLights: false, outline: true, chromatic: false },
  medium: { name: 'medium', label: 'Среднее',  pixelRatio: 1,    shadows: true,  shadowMapSize: 1024, ao: false, bloom: true,  smaa: false, grass: 25, particles: 800,  pointLights: false, outline: true, chromatic: false },
  high:   { name: 'high',   label: 'Высокое',  pixelRatio: 1.5,  shadows: true,  shadowMapSize: 2048, ao: true,  bloom: true,  smaa: true,  grass: 60, particles: 1500, pointLights: true,  outline: true, chromatic: true },
  ultra:  { name: 'ultra',  label: 'Ультра',   pixelRatio: 2,    shadows: true,  shadowMapSize: 4096, ao: true,  bloom: true,  smaa: true,  grass: 120, particles: 3000, pointLights: true, outline: true, chromatic: true },
};

const isMobile = matchMedia('(pointer: coarse)').matches;

export function loadQuality(): { preset: QualityPreset; auto: boolean } {
  const saved = localStorage.getItem('quality') as QualityName | 'auto' | null;
  if (saved && saved !== 'auto' && QUALITY[saved]) return { preset: QUALITY[saved], auto: false };
  return { preset: isMobile ? QUALITY.medium : QUALITY.high, auto: true };
}

/** Следит за FPS и подсказывает, когда снизить качество. */
export class FpsGovernor {
  private frames = 0;
  private acc = 0;
  private lowStreak = 0;
  fps = 60;

  /** Возвращает true, если нужно понизить качество. */
  tick(dt: number): boolean {
    this.frames++; this.acc += dt;
    if (this.acc < 1) return false;
    this.fps = this.frames / this.acc;
    this.frames = 0; this.acc = 0;
    this.lowStreak = this.fps < 40 ? this.lowStreak + 1 : 0;
    if (this.lowStreak >= 3) { this.lowStreak = 0; return true; }
    return false;
  }
}

export function lowerQuality(q: QualityName): QualityName {
  return q === 'ultra' ? 'high' : q === 'high' ? 'medium' : 'low';
}
