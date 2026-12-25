import * as THREE from 'three';

export interface GhibliRimOptions {
  rimColor?: string;
  rimPower?: number;
  rimStrength?: number;
  sunDirection?: THREE.Vector3;
  /** When > 0, replaces stretched UVs with seamless World-Space Triplanar sampling on albedo map! */
  triplanarScale?: number;
  /** Organic meadow soil / mossy stone-path micro-variation blending (matches GPU Grass Sea roots!) */
  meadowGroundBlend?: boolean;
}

export interface StylizedFoliageOptions {
  rimColor?: string;
  sssColor?: string;
  sssStrength?: number;
  windAmplitude?: number;
  windFreq?: number;
  sunDirection?: THREE.Vector3;
}

const DEFAULT_SUN_DIR = new THREE.Vector3(0.56, 0.34, -0.75).normalize();

/** Shared clock uniform ticked once per frame for all stylized foliage & grass wind shaders */
export const foliageWindTimeUniform = { value: 0 };

/**
 * Shared GLSL organic meadow ground tint function used by BOTH:
 * 1) `grassTop` plateau material (`meadowGroundBlend: true`)
 * 2) `LushGrassSea` root color blending (`vHeight = 0.0`)
 * Guarantees 100% seamless zero-seam root-to-terrain color matching!
 */
export const MEADOW_GROUND_BLEND_GLSL = `
float ghibliHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float ghibliValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(ghibliHash21(i), ghibliHash21(i + vec2(1.0, 0.0)), u.x),
    mix(ghibliHash21(i + vec2(0.0, 1.0)), ghibliHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float ghibliFbm2(vec2 p) {
  float v = 0.0;
  v += 0.62 * ghibliValueNoise(p);
  v += 0.38 * ghibliValueNoise(p * 2.17 + vec2(5.2, 1.3));
  return v;
}
vec3 evaluateMeadowGroundVariation(vec3 baseTexCol, vec3 wp) {
  float macroPatch = ghibliFbm2(wp.xz * 0.22);
  float soilMask = smoothstep(0.60, 0.78, ghibliFbm2(wp.xz * 0.36 + vec2(7.1, -3.4)));
  float sunlitPatch = smoothstep(0.35, 0.78, macroPatch);
  // Subtle meandering dirt/moss path + warm sunlit vs cool emerald meadow patches
  vec3 richMoss = baseTexCol * vec3(0.76, 0.90, 0.72);
  vec3 warmMeadow = baseTexCol * vec3(1.12, 1.08, 0.84);
  vec3 softLoam = vec3(0.34, 0.27, 0.17) * (0.85 + 0.3 * macroPatch);
  vec3 col = mix(richMoss, warmMeadow, sunlitPatch);
  col = mix(col, softLoam, soilMask * 0.42);
  return col;
}
`;

/**
 * Injects Studio Ghibli golden-hour sunset rim-lighting, optional World-Space Triplanar Mapping,
 * and optional organic meadow soil/moss ground blending cleanly into MeshStandardMaterial.
 */
export function applyGhibliRimShader(
  material: THREE.MeshStandardMaterial,
  options: GhibliRimOptions = {}
): THREE.MeshStandardMaterial {
  const rimColor = new THREE.Color(options.rimColor ?? '#ffd080');
  const rimPower = options.rimPower ?? 2.5;
  const rimStrength = options.rimStrength ?? 0.52;
  const sunDir = (options.sunDirection ?? DEFAULT_SUN_DIR).clone().normalize();
  const triScale = options.triplanarScale ?? 0;
  const meadowBlend = Boolean(options.meadowGroundBlend);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGhibliRimColor = { value: rimColor };
    shader.uniforms.uGhibliRimPower = { value: rimPower };
    shader.uniforms.uGhibliRimStrength = { value: rimStrength };
    shader.uniforms.uGhibliSunDir = { value: sunDir };
    shader.uniforms.uTriScale = { value: triScale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGhibliWorldNormal;
varying vec3 vGhibliWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 ghibliWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  ghibliWp = instanceMatrix * ghibliWp;
#endif
ghibliWp = modelMatrix * ghibliWp;
vGhibliWorldPos = ghibliWp.xyz;
vec3 ghibliN = objectNormal;
#ifdef USE_INSTANCING
  ghibliN = mat3(instanceMatrix) * ghibliN;
#endif
vGhibliWorldNormal = normalize(mat3(modelMatrix) * ghibliN);`
      );

    let frag = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform vec3 uGhibliRimColor;
uniform float uGhibliRimPower;
uniform float uGhibliRimStrength;
uniform vec3 uGhibliSunDir;
uniform float uTriScale;
varying vec3 vGhibliWorldNormal;
varying vec3 vGhibliWorldPos;
${meadowBlend ? MEADOW_GROUND_BLEND_GLSL : ''}`
    );

    if (triScale > 0) {
      frag = frag.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
vec3 triW = pow(abs(normalize(vGhibliWorldNormal)), vec3(4.5));
triW /= max(triW.x + triW.y + triW.z, 1e-4);
vec4 triX = texture2D(map, vGhibliWorldPos.zy * uTriScale);
vec4 triY = texture2D(map, vGhibliWorldPos.xz * uTriScale);
vec4 triZ = texture2D(map, vGhibliWorldPos.xy * uTriScale);
vec4 sampledDiffuseColor = triX * triW.x + triY * triW.y + triZ * triW.z;
${
  meadowBlend
    ? `if (vGhibliWorldNormal.y > 0.55) {
  sampledDiffuseColor.rgb = evaluateMeadowGroundVariation(sampledDiffuseColor.rgb, vGhibliWorldPos);
}`
    : ''
}
diffuseColor *= sampledDiffuseColor;
#endif`
      );
    }

    frag = frag.replace(
      '#include <dithering_fragment>',
      `vec3 gN = normalize(vGhibliWorldNormal);
vec3 gV = normalize(cameraPosition - vGhibliWorldPos);
float gFresnel = pow(1.0 - clamp(dot(gN, gV), 0.0, 1.0), uGhibliRimPower);
float gSunWrap = smoothstep(-0.32, 0.85, dot(gN, uGhibliSunDir)) * 0.68 + 0.32;
float gUpWrap = smoothstep(-0.28, 0.9, gN.y) * 0.35 + 0.65;
gl_FragColor.rgb += uGhibliRimColor * (gFresnel * gSunWrap * gUpWrap * uGhibliRimStrength);
#include <dithering_fragment>`
    );

    shader.fragmentShader = frag;
  };

  material.customProgramCacheKey = () =>
    `ghibli-rim-${rimColor.getHexString()}-${rimPower.toFixed(1)}-${rimStrength.toFixed(2)}-tri${triScale.toFixed(3)}-mb${meadowBlend ? 1 : 0}`;
  material.needsUpdate = true;
  return material;
}

export function applyStylizedFoliageShader(
  material: THREE.MeshStandardMaterial,
  options: StylizedFoliageOptions = {}
): THREE.MeshStandardMaterial {
  const rimColor = new THREE.Color(options.rimColor ?? '#ffe694');
  const sssColor = new THREE.Color(options.sssColor ?? '#a6e060');
  const sssStrength = options.sssStrength ?? 0.42;
  const windAmp = options.windAmplitude ?? 0.09;
  const windFreq = options.windFreq ?? 1.85;
  const sunDir = (options.sunDirection ?? DEFAULT_SUN_DIR).clone().normalize();

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = foliageWindTimeUniform;
    shader.uniforms.uFolRimColor = { value: rimColor };
    shader.uniforms.uFolSssColor = { value: sssColor };
    shader.uniforms.uFolSssStrength = { value: sssStrength };
    shader.uniforms.uFolSunDir = { value: sunDir };
    shader.uniforms.uFolWindAmp = { value: windAmp };
    shader.uniforms.uFolWindFreq = { value: windFreq };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWindTime;
uniform float uFolWindAmp;
uniform float uFolWindFreq;
varying vec3 vFolWorldPos;
varying vec3 vFolWorldNormal;
varying float vFolHeightWeight;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float folH = clamp((transformed.y - 0.5) * 0.35, 0.0, 1.0);
vFolHeightWeight = folH;
vec4 folWp0 = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  folWp0 = instanceMatrix * folWp0;
#endif
folWp0 = modelMatrix * folWp0;
float folPhase = uWindTime * uFolWindFreq + folWp0.x * 0.45 + folWp0.z * 0.38 + transformed.y * 0.9;
transformed.x += sin(folPhase) * uFolWindAmp * folH;
transformed.z += cos(folPhase * 0.83) * uFolWindAmp * 0.72 * folH;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 folWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  folWp = instanceMatrix * folWp;
#endif
folWp = modelMatrix * folWp;
vFolWorldPos = folWp.xyz;
vec3 folN = objectNormal;
#ifdef USE_INSTANCING
  folN = mat3(instanceMatrix) * folN;
#endif
vFolWorldNormal = normalize(mat3(modelMatrix) * folN);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uFolRimColor;
uniform vec3 uFolSssColor;
uniform float uFolSssStrength;
uniform vec3 uFolSunDir;
varying vec3 vFolWorldPos;
varying vec3 vFolWorldNormal;
varying float vFolHeightWeight;`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 fN = normalize(vFolWorldNormal);
vec3 fV = normalize(cameraPosition - vFolWorldPos);
float backLight = pow(clamp(dot(fV, -uFolSunDir), 0.0, 1.0), 2.8);
float wrapSun = smoothstep(-0.45, 0.85, dot(fN, uFolSunDir)) * 0.55 + 0.45;
float fRim = pow(1.0 - clamp(dot(fN, fV), 0.0, 1.0), 2.4);
gl_FragColor.rgb += uFolSssColor * (backLight * uFolSssStrength * (0.4 + 0.6 * vFolHeightWeight));
gl_FragColor.rgb += uFolRimColor * (fRim * wrapSun * 0.36);
#include <dithering_fragment>`
      );
  };

  material.customProgramCacheKey = () =>
    `stylized-foliage-${rimColor.getHexString()}-${sssColor.getHexString()}-${windAmp.toFixed(2)}`;
  material.needsUpdate = true;
  return material;
}
