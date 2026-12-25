import * as THREE from 'three';

export interface GhibliRimOptions {
  rimColor?: string;
  rimPower?: number;
  rimStrength?: number;
  sunDirection?: THREE.Vector3;
  /** When > 0, replaces stretched UVs with seamless World-Space Triplanar sampling on albedo map! */
  triplanarScale?: number;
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

/** Shared clock uniform ticked once per frame for all stylized foliage wind shaders */
export const foliageWindTimeUniform = { value: 0 };

/**
 * Injects Studio Ghibli golden-hour sunset rim-lighting AND optional World-Space Triplanar Mapping
 * cleanly into MeshStandardMaterial via onBeforeCompile.
 * Triplanar mapping eliminates vertical texture stretching on cliffs, stone pedestals & columns!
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
varying vec3 vGhibliWorldPos;`
    );

    // Optional seamless World-Space Triplanar Albedo sampling (zero stretched cylinder/box UVs!)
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
    `ghibli-rim-${rimColor.getHexString()}-${rimPower.toFixed(1)}-${rimStrength.toFixed(2)}-tri${triScale.toFixed(3)}`;
  material.needsUpdate = true;
  return material;
}

/**
 * Stylized Anime / Ghibli Foliage Shader:
 * - Soft GPU wind-sway vertex motion weighted toward upper canopy leaves
 * - Warm backlit Subsurface Scattering (SSS) translucency when sun shines through leaves
 * - Golden sunset rim highlight
 */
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
vec4 folWp0 = modelMatrix * vec4(transformed, 1.0);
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
// Backlit leaf translucency (strongest when sun shines behind foliage toward viewer)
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
