import * as THREE from 'three';

// Shared wind animation clock updated once per frame
export const foliageWindTimeUniform = { value: 0 };

/**
 * Unified atmospheric lighting uniforms updated once per frame by AtmosphereController.
 * Every terrain deck, v11 Cycles-baked GLB, stylized tree, grass blade, and distant vista
 * reads from this single source of truth so sunlight, cool luminous shadows, Fresnel rim light,
 * and aerial perspective mist harmonize 100% from 0m to 1500m+.
 */
export const v10AtmosphereShaderUniforms = {
  uV10SunDir: { value: new THREE.Vector3(0.55, 0.58, -0.60).normalize() },
  uV10SunColor: { value: new THREE.Color('#fff2d6') },
  uV10ShadowTint: { value: new THREE.Color('#5674ad') },
  uV10SkyHorizon: { value: new THREE.Color('#dceaf2') },
  uV10RimTint: { value: new THREE.Color('#ffedc4') },
};

export const v11AtmosphereShaderUniforms = v10AtmosphereShaderUniforms;

export interface GhibliRimOptions {
  rimColor?: string;
  rimStrength?: number;
  rimPower?: number;
  triplanarScale?: number;
  /** Soft Zelda/Ghibli painterly emerald-jade meadow + warm ivory limestone ground variation */
  meadowGroundBlend?: boolean;
  /** Soft stepped Zelda Toon-PBR diffuse + luminous blue-violet shadow tint (default true) */
  toonPbr?: boolean;
  /** Subtle sun-bleached edge/bevel highlight along architectural ridges (default 0.14) */
  edgeHighlight?: number;
  /** Optional smooth GPU wind sway amplitude (for stylized v11 clumped canopy trees & bushes) */
  windSwayAmp?: number;
  /** Optional backlit translucent SSS strength (for stylized v11 tree foliage) */
  foliageSss?: number;
  foliageSssColor?: string;
}

/**
 * Shared GLSL snippet used identically by both the meadow ground shader AND the GPU Grass Sea!
 * Strictly locked to the v11 Zelda: Tears of the Kingdom × Ghibli controlled palette:
 * calm emerald-jade botanical turf + warm sunlit ochre clover + weathered ivory limestone
 * (ZERO fluorescent neon green!).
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
  f = f * f * (3.0 - 2.0 * f);
  float a = ghibliHash21(i);
  float b = ghibliHash21(i + vec2(1.0, 0.0));
  float c = ghibliHash21(i + vec2(0.0, 1.0));
  float d = ghibliHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec3 evaluateMeadowGroundVariation(vec3 baseGrass, vec3 worldPos) {
  float nMacro = ghibliValueNoise(worldPos.xz * 0.22 + vec2(3.7, 9.2));
  float nMid   = ghibliValueNoise(worldPos.xz * 0.82 + vec2(11.4, -4.1));
  float nFine  = ghibliValueNoise(worldPos.xz * 2.30 + vec2(-6.3, 14.8));
  float fbm = nMacro * 0.56 + nMid * 0.30 + nFine * 0.14;

  // Harmonious Zelda TotK calm emerald-jade + warm sunlit clover + weathered ivory limestone
  vec3 sunlitSageGold = baseGrass * vec3(1.13, 1.09, 0.86);
  vec3 deepJadeShade  = baseGrass * vec3(0.76, 0.86, 0.80);
  vec3 warmIvoryEarth = vec3(0.72, 0.66, 0.54) * (0.88 + 0.20 * nFine);
  vec3 warmLimestone  = vec3(0.82, 0.77, 0.67) * (0.90 + 0.16 * nMid);

  vec3 col = mix(deepJadeShade, sunlitSageGold, smoothstep(0.24, 0.78, fbm));
  float soilMask = smoothstep(0.71, 0.90, nMacro * 0.72 + nMid * 0.28);
  col = mix(col, warmIvoryEarth, soilMask * 0.36);
  float stoneMask = smoothstep(0.78, 0.93, ghibliValueNoise(worldPos.xz * 0.55 + vec2(-18.2, 7.5)));
  col = mix(col, warmLimestone, stoneMask * 0.24);
  return col;
}
`;

/**
 * v11 Zelda: Tears of the Kingdom × Studio Ghibli Stylized Toon-PBR Shader Injection:
 * - Soft 2-band stepped painterly diffuse light wrap (eliminates Three.js plastic specular sheen!)
 * - Luminous translucent blue-violet ambient shadow tint (never muddy gray-black!)
 * - Sun-aligned Fresnel silhouette rim glow synced live to AtmosphereController sun vector
 * - Subtle architectural ridge/bevel chalk-ivory highlight (screen-space normal curvature proxy)
 * - Optional world-space Triplanar projection (zero UV stretching on cylindrical islands)
 * - Optional smooth vertex wind sway & backlit subsurface translucency for v11 sculpted trees
 */
export function applyGhibliRimShader<T extends THREE.MeshStandardMaterial>(
  material: T,
  options: GhibliRimOptions = {}
): T {
  const {
    rimColor = '#ffedc4',
    rimStrength = 0.40,
    rimPower = 2.65,
    triplanarScale = 0,
    meadowGroundBlend = false,
    toonPbr = true,
    edgeHighlight = 0.13,
    windSwayAmp = 0,
    foliageSss = 0,
    foliageSssColor = '#b4d678',
  } = options;

  const rimColVec = new THREE.Color(rimColor);
  const sssColVec = new THREE.Color(foliageSssColor);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGhibliRimColor = { value: rimColVec };
    shader.uniforms.uGhibliRimStrength = { value: rimStrength };
    shader.uniforms.uGhibliRimPower = { value: rimPower };
    shader.uniforms.uTriplanarScale = { value: triplanarScale };
    shader.uniforms.uEdgeHighlight = { value: edgeHighlight };
    shader.uniforms.uWindSwayAmp = { value: windSwayAmp };
    if (windSwayAmp > 0) {
      shader.uniforms.uV11CanopyWindTime = foliageWindTimeUniform;
    }
    shader.uniforms.uFoliageSss = { value: foliageSss };
    shader.uniforms.uFoliageSssColor = { value: sssColVec };
    shader.uniforms.uV10SunDir = v10AtmosphereShaderUniforms.uV10SunDir;
    shader.uniforms.uV10SunColor = v10AtmosphereShaderUniforms.uV10SunColor;
    shader.uniforms.uV10ShadowTint = v10AtmosphereShaderUniforms.uV10ShadowTint;
    shader.uniforms.uV10SkyHorizon = v10AtmosphereShaderUniforms.uV10SkyHorizon;
    shader.uniforms.uV10RimTint = v10AtmosphereShaderUniforms.uV10RimTint;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${windSwayAmp > 0 ? 'uniform float uWindSwayAmp;\nuniform float uV11CanopyWindTime;' : ''}
varying vec3 vGhibliWorldPos;
varying vec3 vGhibliWorldNormal;`
      );

    if (windSwayAmp > 0) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  vec4 wOrig = vec4(0.0, 0.0, 0.0, 1.0);
  #ifdef USE_INSTANCING
    wOrig = instanceMatrix * wOrig;
  #endif
  wOrig = modelMatrix * wOrig;
  float hFac = clamp((transformed.y - 0.35) * 0.28, 0.0, 1.0);
  hFac = hFac * hFac;
  float ph1 = uV11CanopyWindTime * 1.45 + wOrig.x * 0.32 + wOrig.z * 0.28;
  float ph2 = uV11CanopyWindTime * 3.10 + transformed.x * 1.6 + transformed.y * 1.1 + wOrig.z * 0.6;
  transformed.x += (sin(ph1) * uWindSwayAmp + sin(ph2) * uWindSwayAmp * 0.28) * hFac;
  transformed.z += (cos(ph1 * 0.85) * uWindSwayAmp * 0.78 + cos(ph2 * 0.9) * uWindSwayAmp * 0.22) * hFac;
  transformed.y += sin(ph2 * 0.8) * uWindSwayAmp * 0.14 * hFac;
}`
      );
    }

    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
vec4 gWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  gWp = instanceMatrix * gWp;
#endif
gWp = modelMatrix * gWp;
vGhibliWorldPos = gWp.xyz;
vec3 gObjN = objectNormal;
#ifdef USE_INSTANCING
  gObjN = mat3(instanceMatrix) * gObjN;
#endif
vGhibliWorldNormal = normalize(mat3(modelMatrix) * gObjN);`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform vec3 uGhibliRimColor;
uniform float uGhibliRimStrength;
uniform float uGhibliRimPower;
uniform float uTriplanarScale;
uniform float uEdgeHighlight;
uniform float uFoliageSss;
uniform vec3 uFoliageSssColor;
uniform vec3 uV10SunDir;
uniform vec3 uV10SunColor;
uniform vec3 uV10ShadowTint;
uniform vec3 uV10SkyHorizon;
uniform vec3 uV10RimTint;
varying vec3 vGhibliWorldPos;
varying vec3 vGhibliWorldNormal;
${meadowGroundBlend ? MEADOW_GROUND_BLEND_GLSL : ''}`
    );

    if (triplanarScale > 0) {
      const meadowMixLine = meadowGroundBlend
        ? `sampledDiffuseColor.rgb = evaluateMeadowGroundVariation(sampledDiffuseColor.rgb, vGhibliWorldPos);`
        : '';
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec3 triW = abs(normalize(vGhibliWorldNormal));
          triW = pow(triW, vec3(4.5));
          triW /= max(triW.x + triW.y + triW.z, 0.0001);
          vec4 txX = texture2D(map, vGhibliWorldPos.zy * uTriplanarScale);
          vec4 txY = texture2D(map, vGhibliWorldPos.xz * uTriplanarScale);
          vec4 txZ = texture2D(map, vGhibliWorldPos.xy * uTriplanarScale);
          vec4 sampledDiffuseColor = txX * triW.x + txY * triW.y + txZ * triW.z;
          ${meadowMixLine}
          diffuseColor *= sampledDiffuseColor;
        #endif`
      );
    }

    const sssBlock =
      foliageSss > 0
        ? `
float gBack = pow(clamp(dot(gV, -uV10SunDir), 0.0, 1.0), 2.4);
float gUpWrap = smoothstep(-0.25, 0.85, gN.y) * 0.55 + 0.45;
gl_FragColor.rgb += uFoliageSssColor * uV10SunColor * (gBack * 0.52 + gUpWrap * 0.10) * uFoliageSss;`
        : '';

    const toonPbrBlock = toonPbr
      ? `
vec3 gN = normalize(vGhibliWorldNormal);
vec3 gV = normalize(cameraPosition - vGhibliWorldPos);
float gNdotL = dot(gN, uV10SunDir);
// Soft 2-band Zelda Toon-PBR light wrap: warm crisp sunlit crest + luminous blue-violet shadow
float gBand1 = smoothstep(-0.24, 0.26, gNdotL);
float gBand2 = smoothstep(0.42, 0.80, gNdotL);
float gLitFactor = gBand1 * 0.72 + gBand2 * 0.28;

// Luminous translucent blue-violet shadow lift (eliminates muddy black/gray shadow faces)
float gShadowMask = (1.0 - gBand1) * 0.36;
gl_FragColor.rgb = mix(
  gl_FragColor.rgb,
  gl_FragColor.rgb * (0.74 + uV10ShadowTint * 0.62) + uV10ShadowTint * 0.048,
  gShadowMask
);

// Subtle warm sunlit ivory tint on lit planes vs cool sky bounce in shade
gl_FragColor.rgb *= mix(vec3(0.95, 0.97, 1.03), vec3(1.035, 1.01, 0.955), gLitFactor);

// Delicate architectural stone bevel & ridge edge-wear glint
vec3 dNdx = dFdx(gN);
vec3 dNdy = dFdy(gN);
float edgeCurv = clamp((length(dNdx) + length(dNdy)) * 0.95, 0.0, 1.0);
float topFacing = smoothstep(0.38, 0.88, gN.y);
gl_FragColor.rgb += uV10SunColor * (edgeCurv * (0.42 + 0.58 * gBand1) * uEdgeHighlight + topFacing * gBand2 * 0.028);
${sssBlock}
// Directional sunlit Fresnel contour rim light (strictly sun-gated -> zero plastic sheen!)
float gRim = pow(1.0 - clamp(dot(gN, gV), 0.0, 1.0), uGhibliRimPower);
float gSunGate = smoothstep(-0.32, 0.68, gNdotL) * 0.78 + 0.22;
vec3 gFinalRimCol = mix(uGhibliRimColor, uV10RimTint, 0.48);
gl_FragColor.rgb += gFinalRimCol * (gRim * gSunGate * uGhibliRimStrength * 0.68);`
      : `
vec3 gN = normalize(vGhibliWorldNormal);
vec3 gV = normalize(cameraPosition - vGhibliWorldPos);
float gRim = pow(1.0 - clamp(dot(gN, gV), 0.0, 1.0), uGhibliRimPower);
float gSunGate = clamp(dot(gN, uV10SunDir) * 0.5 + 0.5, 0.0, 1.0);
gl_FragColor.rgb += uGhibliRimColor * (gRim * gSunGate * uGhibliRimStrength * 0.60);`;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `${toonPbrBlock}
#include <dithering_fragment>`
    );
  };

  material.customProgramCacheKey = () =>
    `v11-zelda-toon-${rimColor}-${rimStrength.toFixed(2)}-${triplanarScale.toFixed(2)}-${meadowGroundBlend ? 'mb' : 'std'}-${toonPbr ? 'tp' : 'rm'}-${edgeHighlight.toFixed(2)}-${windSwayAmp.toFixed(2)}-${foliageSss.toFixed(2)}`;
  material.needsUpdate = true;
  return material;
}
