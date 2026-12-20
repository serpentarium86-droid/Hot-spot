import * as THREE from 'three';
import type { QualityPreset } from '../engine/Quality';

/**
 * Небо, солнце, туман, окружение для отражений и время суток.
 * У каждой карты своя «погода», а за матч солнце плавно смещается (динамическое время суток).
 */
export interface LightPreset {
  sunElevation: number;   // градусы над горизонтом в начале матча
  sunAzimuth: number;
  sunDrift: number;       // на сколько градусов опустится солнце за матч
  sunColor: string; sunIntensity: number;
  skyTop: string; skyHorizon: string; ground: string;
  hemiIntensity: number;
  fogColor: string; fogDensity: number;
  exposure: number;
}

export const LIGHT_PRESETS: Record<string, LightPreset> = {
  // Склад: жаркий полдень, пыльная дымка
  sklad: { sunElevation: 48, sunAzimuth: 135, sunDrift: 0, sunColor: '#fff2de', sunIntensity: 3.3, skyTop: '#8a97b3', skyHorizon: '#97a0b4', ground: '#a89272', hemiIntensity: 1.15, fogColor: '#97a0b4', fogDensity: 0.0035, exposure: 1.0 },
  // Оазис: золотой час, длинные тени
  oasis: { sunElevation: 32, sunAzimuth: 120, sunDrift: 16, sunColor: '#ffc27a', sunIntensity: 3.0, skyTop: '#4a6fa8', skyHorizon: '#f6b77d', ground: '#c99a62', hemiIntensity: 1.1, fogColor: '#f0c08e', fogDensity: 0.007, exposure: 1.08 },
  // Завод: вечер, холодное небо, тёплые лампы
  zavod: { sunElevation: 22, sunAzimuth: 200, sunDrift: 0, sunColor: '#ffb27a', sunIntensity: 2.8, skyTop: '#4f84b3', skyHorizon: '#99a7b1', ground: '#77706c', hemiIntensity: 1.35, fogColor: '#99a7b1', fogDensity: 0.006, exposure: 1.15 },
  ballast: { sunElevation: 48, sunAzimuth: 160, sunDrift: 0, sunColor: '#fff2de', sunIntensity: 3.3, skyTop: '#8a97b3', skyHorizon: '#97a0b4', ground: '#a8906c', hemiIntensity: 1.15, fogColor: '#97a0b4', fogDensity: 0.0035, exposure: 1.0 },
  ballast2: { sunElevation: 48, sunAzimuth: 145, sunDrift: 0, sunColor: '#fff2de', sunIntensity: 3.3, skyTop: '#8a97b3', skyHorizon: '#97a0b4', ground: '#a8906c', hemiIntensity: 1.15, fogColor: '#97a0b4', fogDensity: 0.0035, exposure: 1.0 },
  asphalt: { sunElevation: 48, sunAzimuth: 210, sunDrift: 0, sunColor: '#fff2de', sunIntensity: 3.4, skyTop: '#8a97b3', skyHorizon: '#97a0b4', ground: '#6e6a66', hemiIntensity: 1.2, fogColor: '#97a0b4', fogDensity: 0.003, exposure: 1.0 },
  // случайные карты: по теме
  gen_jungle: { sunElevation: 55, sunAzimuth: 140, sunDrift: 10, sunColor: '#fff0c8', sunIntensity: 2.6, skyTop: '#5f8fb0', skyHorizon: '#cfe0c0', ground: '#4f6f3a', hemiIntensity: 1.3, fogColor: '#a9c4a0', fogDensity: 0.012, exposure: 1.05 },
  gen_desert: { sunElevation: 62, sunAzimuth: 150, sunDrift: 18, sunColor: '#fff0d0', sunIntensity: 3.4, skyTop: '#3d78c0', skyHorizon: '#f6deb0', ground: '#d8b47a', hemiIntensity: 1.1, fogColor: '#f0d8a8', fogDensity: 0.005, exposure: 0.98 },
  gen_arctic: { sunElevation: 30, sunAzimuth: 200, sunDrift: 0, sunColor: '#f2f4f8', sunIntensity: 1.7, skyTop: '#97a1b2', skyHorizon: '#888d97', ground: '#dfe8f0', hemiIntensity: 1.9, fogColor: '#c9ced6', fogDensity: 0.009, exposure: 0.95 },
  gen_moon: { sunElevation: 38, sunAzimuth: 120, sunDrift: 4, sunColor: '#ffffff', sunIntensity: 4.0, skyTop: '#000004', skyHorizon: '#14142a', ground: '#55555c', hemiIntensity: 0.9, fogColor: '#08080f', fogDensity: 0.001, exposure: 1.3 },
  gen_mars: { sunElevation: 35, sunAzimuth: 160, sunDrift: 8, sunColor: '#ffd2a8', sunIntensity: 2.8, skyTop: '#b4775a', skyHorizon: '#e8b08a', ground: '#8a4a32', hemiIntensity: 1.1, fogColor: '#d49a78', fogDensity: 0.009, exposure: 1.05 },
  // «Зомби-оборона»: ночная улица — луна, холодный туман, тёплый свет фонарей и пожаров
  zstreet: { sunElevation: 46, sunAzimuth: 200, sunDrift: 0, sunColor: '#b4c4ff', sunIntensity: 1.9, skyTop: '#070a16', skyHorizon: '#26304a', ground: '#3a3a44', hemiIntensity: 1.0, fogColor: '#1c2438', fogDensity: 0.007, exposure: 1.45 },
  gen_building: { sunElevation: 70, sunAzimuth: 150, sunDrift: 4, sunColor: '#fff4e4', sunIntensity: 1.6, skyTop: '#6a7f9c', skyHorizon: '#c8d0dc', ground: '#8a8680', hemiIntensity: 1.6, fogColor: '#8a8680', fogDensity: 0.0012, exposure: 1.1 },
};

/** Фото-небо (CC0, Poly Haven, «puresky» HDRI в виде JPG 4096×2048) для каждого пресета. Нет в списке — процедурное небо. */
export const SKY_FOR: Record<string, string> = {
  sklad: 'cumulus', ballast: 'cumulus', ballast2: 'cumulus', asphalt: 'cumulus', gen_desert: 'cumulus', gen_jungle: 'cumulus',
  oasis: 'afternoon', zavod: 'sunset', gen_arctic: 'overcast',
};
interface SkyMeta { file: string; sunU: number; horizon: string; top: string }
let skyMetaP: Promise<Record<string, SkyMeta> | null> | null = null;
const loadSkyMeta = (): Promise<Record<string, SkyMeta> | null> =>
  (skyMetaP ??= fetch('textures/sky/sky.json').then((r) => (r.ok ? r.json() as Promise<Record<string, SkyMeta>> : null)).catch(() => null));
const skyTex = new Map<string, Promise<THREE.Texture | null>>();
function loadSkyTex(file: string): Promise<THREE.Texture | null> {
  let p = skyTex.get(file);
  if (!p) {
    p = new THREE.TextureLoader().loadAsync(file).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;   // без мипмапов — не будет шва на стыке панорамы
      t.wrapS = THREE.RepeatWrapping;
      return t;
    }).catch(() => null);
    skyTex.set(file, p);
  }
  return p;
}
/** Заранее подгрузить описание неба (вызывается при старте). */
export function preloadSkies(): void { void loadSkyMeta(); }

export class Environment {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envScene = new THREE.Scene();
  preset: LightPreset = LIGHT_PRESETS.sklad;
  private dayT = 0;
  private envTimer = 0;
  private skyToken = 0;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    this.sun = new THREE.DirectionalLight('#ffffff', 3);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1);
    scene.add(this.hemi);

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() }, uTime: { value: 0 }, uNight: { value: 0 },
        uSkyTex: { value: null as THREE.Texture | null }, uUseTex: { value: 0 }, uSkyRot: { value: 0 }, uSkyGain: { value: 1.25 },
      },
      vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop, uHorizon, uGround, uSunDir, uSunColor; uniform float uTime, uNight; varying vec3 vDir;
        uniform sampler2D uSkyTex; uniform float uUseTex, uSkyRot, uSkyGain;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += n2(p) * a; p *= 2.03; a *= 0.5; } return s; }
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(h, 0.55)) : mix(uHorizon, uGround, pow(-h, 0.4));
          float s = max(dot(d, uSunDir), 0.0);
          if (uUseTex > 0.5) {
            // фото-панорама неба; ниже горизонта плавно уходим в цвет земли/дымки
            float u = atan(d.z, d.x) / 6.2831853 + 0.5 + uSkyRot;
            float v = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;
            vec3 tc = texture2D(uSkyTex, vec2(fract(u), max(v, 0.503))).rgb * uSkyGain;
            col = mix(col, tc, smoothstep(-0.06, 0.02, h));
            col += uSunColor * pow(s, 2500.0) * 5.0;   // яркое ядро солнца — для свечения (bloom)
          } else {
          // солнце + ореол
          col += uSunColor * (pow(s, 900.0) * 30.0 + pow(s, 12.0) * 0.35);
          }
          // облака (fbm на «куполе»)
          if (h > 0.0 && uUseTex < 0.5) {
            vec2 uv = d.xz / (h + 0.15) * 1.2 + vec2(uTime * 0.01, 0.0);
            float c = smoothstep(0.5, 0.8, fbm(uv));
            vec3 cloudCol = mix(uHorizon * 1.1, vec3(1.0), 0.4) * (0.7 + 0.5 * pow(s, 4.0));
            col = mix(col, cloudCol, c * smoothstep(0.0, 0.25, h) * 0.85);
            // звёзды ночью
            float st = step(0.997, h21(floor(d.xz / (h + 0.3) * 300.0)));
            col += vec3(st) * uNight * smoothstep(0.1, 0.4, h);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);
    // отдельная сцена с копией неба — для генерации карты отражений
    this.envScene.add(new THREE.Mesh(this.sky.geometry, this.skyMat));
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** Применить пресет карты и качество теней. */
  apply(mapId: string, q: QualityPreset): void {
    this.preset = LIGHT_PRESETS[mapId] ?? LIGHT_PRESETS.sklad;
    this.dayT = 0;
    const u = this.skyMat.uniforms;
    u.uUseTex.value = 0;
    const skyId = SKY_FOR[mapId], token = ++this.skyToken;
    if (skyId) {
      // фото-небо: дымка и свет неба подстраиваются под цвета панорамы, солнце стоит на месте
      this.preset = { ...this.preset, sunDrift: 0 };
      void loadSkyMeta().then(async (meta) => {
        const m = meta?.[skyId];
        if (!m) return;
        const t = await loadSkyTex(m.file);
        if (!t || token !== this.skyToken) return;
        this.preset = { ...this.preset, skyHorizon: m.horizon, skyTop: m.top, fogColor: m.horizon };
        (this.scene.fog as THREE.FogExp2).color.set(m.horizon);
        u.uSkyTex.value = t; u.uUseTex.value = 1;
        // поворачиваем панораму так, чтобы солнце на ней совпало с направлением света
        u.uSkyRot.value = m.sunU - 0.5 - THREE.MathUtils.degToRad(this.preset.sunAzimuth) / (Math.PI * 2);
        this.envTimer = 0;   // пересчитать отражения с настоящим небом
      });
    }
    const p = this.preset;
    this.scene.fog = new THREE.FogExp2(p.fogColor, p.fogDensity);
    this.renderer.toneMappingExposure = p.exposure;
    this.sun.castShadow = q.shadows;
    this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    this.sun.shadow.map?.dispose(); this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    const cam = this.sun.shadow.camera;
    cam.left = -34; cam.right = 34; cam.top = 34; cam.bottom = -34; cam.near = 1; cam.far = 120;
    cam.updateProjectionMatrix();
    this.update(0, new THREE.Vector3(), true);
  }

  /**
   * @param matchK доля прошедшего матча 0..1 — солнце плавно опускается
   * @param focus точка, вокруг которой строится карта теней (игрок)
   */
  update(matchK: number, focus: THREE.Vector3, force = false): void {
    const p = this.preset;
    this.dayT += (matchK - this.dayT) * 0.02;
    const elev = THREE.MathUtils.degToRad(p.sunElevation - p.sunDrift * this.dayT);
    const az = THREE.MathUtils.degToRad(p.sunAzimuth);
    const dir = new THREE.Vector3(Math.cos(elev) * Math.cos(az), Math.sin(elev), Math.cos(elev) * Math.sin(az));
    // закат: солнце краснеет и слабеет
    const low = THREE.MathUtils.clamp(1 - Math.sin(elev) / 0.6, 0, 1);
    const sunCol = new THREE.Color(p.sunColor).lerp(new THREE.Color('#ff6a3a'), low * 0.5);
    this.sun.color.copy(sunCol);
    this.sun.intensity = p.sunIntensity * (1 - low * 0.35);
    // карта теней следует за игроком; позиция привязана к текселям, чтобы тени не «дрожали»
    const texel = 52 / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.position.set(fx + dir.x * 60, dir.y * 60, fz + dir.z * 60);
    this.sun.target.position.set(fx, 0, fz);
    this.hemi.color.set(p.skyTop).lerp(new THREE.Color('#ffffff'), 0.35);
    this.hemi.groundColor.set(p.ground);
    this.hemi.intensity = p.hemiIntensity;
    const u = this.skyMat.uniforms;
    u.uTop.value.set(p.skyTop); u.uHorizon.value.set(p.skyHorizon).lerp(new THREE.Color('#ff8a5a'), low * 0.3);
    u.uGround.value.set(p.ground); u.uSunDir.value.copy(dir); u.uSunColor.value.copy(sunCol);
    u.uNight.value = p.sunElevation < 25 ? 0.6 : 0;
    u.uTime.value = performance.now() / 1000;
    this.sky.position.copy(focus);
    // карта отражений пересчитывается редко (дорогая операция)
    this.envTimer -= 1;
    if (force || this.envTimer <= 0) {
      this.envTimer = 600;
      const rt = this.pmrem.fromScene(this.envScene, 0.02);
      this.envRT?.dispose();
      this.envRT = rt;
      this.scene.environment = rt.texture;
      this.scene.environmentIntensity = this.skyMat.uniforms.uUseTex.value ? 0.8 : 0.55;
    }
  }
}
