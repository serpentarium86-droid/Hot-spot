import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LUTPass } from 'three/addons/postprocessing/LUTPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import type { QualityPreset } from '../engine/Quality';

/**
 * Пайплайн постобработки:
 * Render → GTAO (High+) → Bloom → Output (ACES + sRGB) → LUT (грейдинг карты) → Final → SMAA (High+)
 * Final: туман войны (маска обзора), tilt-shift DoF, хроматическая аберрация, виньетка,
 * зерно плёнки, красная виньетка урона, искажение горячего воздуха.
 */

export interface Grade { shadows: string; highlights: string; saturation: number; contrast: number; warmth: number }
export const GRADES: Record<string, Grade> = {
  sklad: { shadows: '#26303f', highlights: '#fff6e8', saturation: 1.06, contrast: 1.08, warmth: 0.0 },
  oasis: { shadows: '#3d2f5a', highlights: '#ffc890', saturation: 1.12, contrast: 1.05, warmth: 0.06 },
  zavod: { shadows: '#1f2d4a', highlights: '#ffb37a', saturation: 1.0, contrast: 1.1, warmth: -0.02 },
  ballast: { shadows: '#26303f', highlights: '#fff6e8', saturation: 1.06, contrast: 1.08, warmth: 0.0 },
  ballast2: { shadows: '#26303f', highlights: '#fff6e8', saturation: 1.06, contrast: 1.08, warmth: 0.0 },
  asphalt: { shadows: '#26303f', highlights: '#fff6e8', saturation: 1.06, contrast: 1.08, warmth: 0.0 },
  gen_jungle: { shadows: '#1e3a2a', highlights: '#f0f0b0', saturation: 1.18, contrast: 1.06, warmth: 0.02 },
  gen_desert: { shadows: '#4a3050', highlights: '#ffd8a0', saturation: 1.1, contrast: 1.08, warmth: 0.08 },
  gen_arctic: { shadows: '#2a3a5a', highlights: '#f0f6ff', saturation: 0.9, contrast: 1.05, warmth: -0.06 },
  gen_moon: { shadows: '#101018', highlights: '#f4f4ff', saturation: 0.55, contrast: 1.2, warmth: -0.02 },
  gen_mars: { shadows: '#3a1e24', highlights: '#ffc8a0', saturation: 1.1, contrast: 1.1, warmth: 0.1 },
  zstreet: { shadows: '#101a30', highlights: '#ffc890', saturation: 1.05, contrast: 1.14, warmth: 0.02 },
  gen_building: { shadows: '#2a3040', highlights: '#fff2dc', saturation: 0.98, contrast: 1.05, warmth: 0.01 },
};

/** Процедурный 3D LUT 32³: split-toning, насыщенность, контраст, температура. */
export function makeLut(g: Grade): THREE.Data3DTexture {
  const N = 32, data = new Uint8Array(N * N * N * 4);
  const sh = new THREE.Color(g.shadows), hi = new THREE.Color(g.highlights);
  for (let b = 0; b < N; b++) for (let gg = 0; gg < N; gg++) for (let r = 0; r < N; r++) {
    let R = r / (N - 1), G = gg / (N - 1), B = b / (N - 1);
    const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    // split toning: тени тянем к цвету теней, света — к цвету светов (мягко, по яркости)
    const ws = Math.pow(1 - l, 2) * 0.22, wh = Math.pow(l, 2) * 0.16;
    R += (sh.r - R) * ws + (hi.r - R) * wh; G += (sh.g - G) * ws + (hi.g - G) * wh; B += (sh.b - B) * ws + (hi.b - B) * wh;
    // насыщенность и контраст (S-кривая вокруг 0.5)
    const l2 = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    R = l2 + (R - l2) * g.saturation; G = l2 + (G - l2) * g.saturation; B = l2 + (B - l2) * g.saturation;
    const c = (x: number): number => THREE.MathUtils.clamp((x - 0.5) * g.contrast + 0.5, 0, 1);
    R = c(R + g.warmth); G = c(G + g.warmth * 0.3); B = c(B - g.warmth);
    const i = (b * N * N + gg * N + r) * 4;
    data[i] = R * 255; data[i + 1] = G * 255; data[i + 2] = B * 255; data[i + 3] = 255;
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tFov: { value: null as THREE.Texture | null },
    uUseFov: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uVignette: { value: 0.22 },
    uGrain: { value: 0.018 },
    uCA: { value: 0.0015 },
    uDamage: { value: 0 },
    uTilt: { value: 1 },
    uHeat: { value: Array.from({ length: 4 }, () => new THREE.Vector3(-1, -1, 0)) },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform sampler2D tFov; uniform float uUseFov;
    uniform vec2 uRes; uniform float uTime, uVignette, uGrain, uCA, uDamage, uTilt;
    uniform vec3 uHeat[4];
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      // искажение горячего воздуха над огнём (uHeat: xy — экран, z — радиус)
      for (int i = 0; i < 4; i++) {
        vec3 h = uHeat[i];
        if (h.z <= 0.0) continue;
        vec2 d = (uv - h.xy) * vec2(uRes.x / uRes.y, 1.0);
        float k = smoothstep(h.z, 0.0, length(d)) * step(h.y, uv.y + h.z * 0.3);
        uv.x += sin(uv.y * 90.0 - uTime * 9.0) * 0.0025 * k;
        uv.y += cos(uv.x * 70.0 + uTime * 7.0) * 0.0015 * k;
      }
      vec2 dc = uv - 0.5;
      float ca = uCA + uDamage * 0.006;
      // хроматическая аберрация растёт к краям
      vec3 col;
      col.r = texture2D(tDiffuse, uv + dc * ca * 2.0).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - dc * ca * 2.0).b;
      // tilt-shift DoF: размываем верх и низ кадра («миниатюрный» вид сверху)
      float blur = smoothstep(0.36, 0.62, abs(uv.y - 0.5)) * uTilt;
      if (blur > 0.01) {
        vec3 acc = col; float wsum = 1.0;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.785398;
          vec2 o = vec2(cos(a), sin(a)) * blur * 2.5 / uRes;
          acc += texture2D(tDiffuse, uv + o).rgb + texture2D(tDiffuse, uv + o * 2.0).rgb;
          wsum += 2.0;
        }
        col = acc / wsum;
      }
      // туман войны: всё вне конуса обзора темнее и менее насыщено
      if (uUseFov > 0.5) {
        float vis = texture2D(tFov, vUv).r;
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 hidden = mix(vec3(l), col, 0.35) * 0.38;
        col = mix(hidden, col, vis);
      }
      // виньетка + урон
      float v = smoothstep(0.9, 0.25, length(dc * vec2(1.0, 0.85)));
      col *= mix(1.0 - uVignette, 1.0, v);
      col = mix(col, vec3(0.75, 0.05, 0.03), (1.0 - v) * uDamage * 0.75);
      // зерно плёнки
      col += (hash(uv * uRes + fract(uTime) * 100.0) - 0.5) * uGrain;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class PostFX {
  readonly composer: EffectComposer;
  private gtao: GTAOPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private lut: LUTPass;
  readonly final: ShaderPass;
  private luts = new Map<string, THREE.Data3DTexture>();

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, q: QualityPreset) {
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));
    const size = renderer.getSize(new THREE.Vector2());
    if (q.ao) {
      this.gtao = new GTAOPass(scene, camera, size.x, size.y);
      this.gtao.blendIntensity = 0.85;
      this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12 });
      this.composer.addPass(this.gtao);
    }
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(size, 0.55, 0.55, 0.88);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    this.lut = new LUTPass({ intensity: 1 });
    this.composer.addPass(this.lut);
    this.final = new ShaderPass(FinalShader);
    this.final.uniforms.uCA.value = q.chromatic ? 0.0006 : 0;   // чуть-чуть, иначе «радужные» края портят картинку
    this.final.uniforms.uTilt.value = q.name === 'low' ? 0 : 1;
    this.composer.addPass(this.final);
    if (q.smaa) this.composer.addPass(new SMAAPass());
  }

  setGrade(mapId: string): void {
    let l = this.luts.get(mapId);
    if (!l) { l = makeLut(GRADES[mapId] ?? GRADES.sklad); this.luts.set(mapId, l); }
    this.lut.lut = l;
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    const pr = this.renderer.getPixelRatio();
    this.final.uniforms.uRes.value.set(w * pr, h * pr);
  }

  render(dt: number): void {
    this.final.uniforms.uTime.value += dt;
    this.composer.render(dt);
  }

  dispose(): void { this.composer.dispose(); this.gtao?.dispose(); this.bloom?.dispose(); }
}
