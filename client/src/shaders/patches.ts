import * as THREE from 'three';

/**
 * Вставки в стандартные шейдеры Three.js через onBeforeCompile.
 * Так мы сохраняем весь PBR (свет, тени, туман, env map) и добавляем свои эффекты.
 */

/** Общие униформы времени и ветра — обновляются один раз за кадр. */
export const globalUniforms = {
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector2(1, 0.4) },
};

const NOISE_GLSL = /* glsl */ `
float fxHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fxNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fxHash(i + vec3(0,0,0)), fxHash(i + vec3(1,0,0)), f.x), mix(fxHash(i + vec3(0,1,0)), fxHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(fxHash(i + vec3(0,0,1)), fxHash(i + vec3(1,0,1)), f.x), mix(fxHash(i + vec3(0,1,1)), fxHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

export interface CharacterUniforms {
  uFlash: { value: number };     // 0..1 — белая вспышка при попадании
  uDissolve: { value: number };  // 0..1 — растворение при смерти
  uShield: { value: number };    // 0..1 — голубое мерцание неуязвимости
}

/**
 * Эффекты персонажа: hit-flash, dissolve (с горящей кромкой) и щит.
 * Униформы общие для всех материалов одного персонажа.
 */
export function patchCharacter(mat: THREE.MeshStandardMaterial, u: CharacterUniforms): void {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, globalUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFxPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFxPos = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFxPos;\nuniform float uFlash; uniform float uDissolve; uniform float uShield; uniform float uTime;\n${NOISE_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float fxN = fxNoise(vFxPos * 9.0) * 0.7 + fxNoise(vFxPos * 23.0) * 0.3;
        if (fxN < uDissolve) discard;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float fxEdge = smoothstep(uDissolve + 0.08, uDissolve, fxN) * step(0.001, uDissolve);
        totalEmissiveRadiance += vec3(1.0, 0.45, 0.1) * fxEdge * 6.0;
        totalEmissiveRadiance += vec3(uFlash) * 1.6;
        float fxSh = uShield * (0.5 + 0.5 * sin(uTime * 14.0 + vFxPos.y * 20.0));
        totalEmissiveRadiance += vec3(0.25, 0.6, 1.0) * fxSh * 0.8;`);
  };
  mat.customProgramCacheKey = () => 'character';
}

/**
 * Inverted hull outline: та же геометрия, вывернутая наизнанку и раздутая вдоль нормалей.
 * Работает и для SkinnedMesh (сдвиг после скиннинга).
 */
export function createOutlineMaterial(thickness: number, color = 0x1a1410, u?: CharacterUniforms): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uThick = { value: thickness };
    if (u) Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uThick;\nvarying vec3 vFxPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFxPos = position;')
      .replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed += normalize(objectNormal) * uThick;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFxPos;\nuniform float uDissolve;\n${NOISE_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float fxN = fxNoise(vFxPos * 9.0) * 0.7 + fxNoise(vFxPos * 23.0) * 0.3;
        if (fxN < uDissolve + 0.02) discard;`);
    if (!u) sh.uniforms.uDissolve = { value: 0 };
  };
  m.customProgramCacheKey = () => 'outline';
  return m;
}

/** Ветер для травы (InstancedMesh): верх травинки качается, низ стоит. */
export function patchWind(mat: THREE.MeshStandardMaterial, strength = 0.18): void {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, globalUniforms);
    sh.uniforms.uWindStrength = { value: strength };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform vec2 uWind; uniform float uWindStrength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 wpos = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #else
          vec3 wpos = vec3(0.0);
        #endif
        float bend = pow(max(position.y, 0.0), 1.5);
        float gust = sin(uTime * 1.7 + wpos.x * 0.35 + wpos.z * 0.22) * 0.6 + sin(uTime * 3.1 + wpos.x * 1.3) * 0.25;
        transformed.x += uWind.x * gust * bend * uWindStrength;
        transformed.z += uWind.y * gust * bend * uWindStrength;`);
  };
  mat.customProgramCacheKey = () => 'wind';
}

/**
 * Трипланарное наложение текстур (для скал): не нужна UV-развёртка, нет растяжения.
 * Используются map и normalMap материала.
 */
export function patchTriplanar(mat: THREE.MeshStandardMaterial, scale: number): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTriScale = { value: scale };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTriPos; varying vec3 vTriNrm;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vTriPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTriNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTriPos; varying vec3 vTriNrm; uniform float uTriScale;
        vec4 triSample(sampler2D t) {
          vec3 b = pow(abs(vTriNrm), vec3(4.0)); b /= (b.x + b.y + b.z);
          return texture2D(t, vTriPos.zy * uTriScale) * b.x + texture2D(t, vTriPos.xz * uTriScale) * b.y + texture2D(t, vTriPos.xy * uTriScale) * b.z;
        }`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = triSample(map);
          diffuseColor *= sampledDiffuseColor;
        #endif`)
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP
          vec3 tn = triSample(normalMap).xyz * 2.0 - 1.0;
          normal = normalize(normal + vec3(tn.xy * 0.6, 0.0));
        #endif`);
  };
  mat.customProgramCacheKey = () => 'triplanar' + scale;
}

/** Энергетический луч над ящиком с оружием: бегущие вверх полосы и мерцание. */
export function createEnergyMaterial(color: THREE.ColorRepresentation): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...globalUniforms, uColor: { value: new THREE.Color(color) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uColor; varying vec2 vUv;
      void main() {
        float bands = 0.5 + 0.5 * sin(vUv.y * 24.0 - uTime * 6.0);
        float fade = pow(1.0 - vUv.y, 1.6);
        float edge = pow(sin(vUv.x * 3.14159), 2.0);
        float a = fade * (0.25 + bands * 0.55) * (0.4 + 0.6 * edge);
        gl_FragColor = vec4(uColor * (1.5 + bands), a);
      }`,
  });
}

/**
 * Вода в фонтане: анимированные нормали из суммы волн, френель, фальшивое преломление
 * (искажённая плитка дна) и пена у бортика.
 */
export function createWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...globalUniforms, uDeep: { value: new THREE.Color('#1f6f8f') }, uShallow: { value: new THREE.Color('#56c1c9') }, uSky: { value: new THREE.Color('#bfe3ff') } },
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vWorld;
      void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky;
      varying vec2 vUv; varying vec3 vWorld;
      vec2 waves(vec2 p) {
        vec2 g = vec2(0.0);
        g += vec2(cos(p.x * 3.1 + uTime * 1.3), sin(p.y * 2.7 + uTime * 1.1)) * 0.5;
        g += vec2(cos(p.y * 5.3 - uTime * 1.7), sin(p.x * 4.9 + uTime * 1.9)) * 0.3;
        float r = length(vUv - 0.5);
        g += normalize(vUv - 0.5 + 1e-4) * sin(r * 40.0 - uTime * 4.0) * 0.4 * (1.0 - r * 2.0); // круги от струи
        return g;
      }
      void main() {
        vec2 c = vUv - 0.5; float r = length(c) * 2.0;
        if (r > 1.0) discard;
        vec2 g = waves(vWorld.xz);
        vec3 n = normalize(vec3(-g.x * 0.15, 1.0, -g.y * 0.15));
        vec3 view = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n, view), 0.0), 3.0);
        // «преломлённое» дно: плитка, сдвинутая нормалями
        vec2 bp = (vWorld.xz + n.xz * 0.25) * 3.0;
        float tile = step(0.06, fract(bp.x)) * step(0.06, fract(bp.y));
        vec3 bottom = mix(uDeep * 0.6, uShallow, tile * 0.35 + 0.4);
        vec3 col = mix(bottom, uDeep, r * 0.5);
        col = mix(col, uSky, fres * 0.6);
        // блик солнца
        vec3 sun = normalize(vec3(0.5, 0.8, 0.3));
        col += pow(max(dot(reflect(-sun, n), view), 0.0), 64.0) * 1.5;
        // пена у бортика и вокруг струи
        float foam = smoothstep(0.82, 0.98, r) + smoothstep(0.18, 0.0, r);
        foam *= 0.6 + 0.4 * sin(atan(c.y, c.x) * 18.0 + uTime * 3.0 + vWorld.x);
        col = mix(col, vec3(1.0), clamp(foam, 0.0, 1.0) * 0.8);
        gl_FragColor = vec4(col, 0.9);
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * Лужи после дождя: по мировым координатам XZ шум выбирает пятна, где поверхность
 * темнее, почти зеркальная (отражает небо) и без рельефа. Для асфальта.
 */
export function patchPuddles(mat: THREE.MeshStandardMaterial, amount = 0.5): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uPuddle = { value: amount };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPudPos;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vPudPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vPudPos; uniform float uPuddle;
        float pdH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float pdN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(pdH(i), pdH(i + vec2(1, 0)), f.x), mix(pdH(i + vec2(0, 1)), pdH(i + vec2(1, 1)), f.x), f.y); }
        float pdF(vec2 p) { return pdN(p) * 0.55 + pdN(p * 2.1 + 7.3) * 0.3 + pdN(p * 4.7 + 3.1) * 0.15; }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float pdV = pdF(vPudPos.xz * 0.11);
        float wet = smoothstep(0.6 - uPuddle * 0.12, 0.62 - uPuddle * 0.12, pdV);   // лужа
        float damp = smoothstep(0.4, 0.54, pdV) * 0.6;                            // влажные края
        roughnessFactor = mix(roughnessFactor, 0.35, damp);
        roughnessFactor = mix(roughnessFactor, 0.03, wet);
        diffuseColor.rgb *= mix(1.0, 0.5, max(wet, damp * 0.5));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, wet));`);
  };
  mat.customProgramCacheKey = () => 'puddles' + amount;
}
