import * as THREE from 'three';

export interface GhibliRimOptions {
  rimColor?: string;
  rimPower?: number;
  rimStrength?: number;
  sunDirection?: THREE.Vector3;
}

const DEFAULT_SUN_DIR = new THREE.Vector3(0.55, 0.34, -0.76).normalize();

/**
 * Injects warm Studio Ghibli golden-hour sunset rim-lighting (view Fresnel modulated by sun backlight)
 * cleanly into Three.js MeshStandardMaterial via onBeforeCompile.
 */
export function applyGhibliRimShader(
  material: THREE.MeshStandardMaterial,
  options: GhibliRimOptions = {}
): THREE.MeshStandardMaterial {
  const rimColor = new THREE.Color(options.rimColor ?? '#ffd080');
  const rimPower = options.rimPower ?? 2.6;
  const rimStrength = options.rimStrength ?? 0.55;
  const sunDir = (options.sunDirection ?? DEFAULT_SUN_DIR).clone().normalize();

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGhibliRimColor = { value: rimColor };
    shader.uniforms.uGhibliRimPower = { value: rimPower };
    shader.uniforms.uGhibliRimStrength = { value: rimStrength };
    shader.uniforms.uGhibliSunDir = { value: sunDir };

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

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uGhibliRimColor;
uniform float uGhibliRimPower;
uniform float uGhibliRimStrength;
uniform vec3 uGhibliSunDir;
varying vec3 vGhibliWorldNormal;
varying vec3 vGhibliWorldPos;`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 gN = normalize(vGhibliWorldNormal);
vec3 gV = normalize(cameraPosition - vGhibliWorldPos);
float gFresnel = pow(1.0 - clamp(dot(gN, gV), 0.0, 1.0), uGhibliRimPower);
// Stronger rim glow on edges catching warm golden sunset backlight & upward sky
float gSunWrap = smoothstep(-0.35, 0.85, dot(gN, uGhibliSunDir)) * 0.65 + 0.35;
float gUpWrap = smoothstep(-0.3, 0.9, gN.y) * 0.35 + 0.65;
gl_FragColor.rgb += uGhibliRimColor * (gFresnel * gSunWrap * gUpWrap * uGhibliRimStrength);
#include <dithering_fragment>`
      );
  };

  material.customProgramCacheKey = () =>
    `ghibli-rim-${rimColor.getHexString()}-${rimPower.toFixed(1)}-${rimStrength.toFixed(2)}`;
  material.needsUpdate = true;
  return material;
}

export function configureTiledTexture(
  texture: THREE.Texture,
  repeatX: number,
  repeatY: number,
  isColorMap: boolean
): THREE.Texture {
  const cloned = texture.clone();
  cloned.wrapS = THREE.RepeatWrapping;
  cloned.wrapT = THREE.RepeatWrapping;
  cloned.repeat.set(repeatX, repeatY);
  cloned.anisotropy = 8;
  cloned.colorSpace = isColorMap ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  cloned.needsUpdate = true;
  return cloned;
}
