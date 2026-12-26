import * as THREE from 'three';

// Shared wind animation clock updated once per frame
export const foliageWindTimeUniform = { value: 0 };

/**
 * Unified atmospheric lighting uniforms updated once per frame by AtmosphereController.
 * Every terrain, monument, v10 GLB, and prop material reads from this single source of truth
 * so sunlight direction, cool twilight shadows, rim light, and aerial perspective match 100%.
 */
export const v10AtmosphereShaderUniforms = {
  uV10SunDir: { value: new THREE.Vector3(0.55, 0.58, -0.60).normalize() },
  uV10SunColor: { value: new THREE.Color('#fff1d4') },
  uV10ShadowTint: { value: new THREE.Color('#5a74a8') },
  uV10SkyHorizon: { value: new THREE.Color('#e8dcc4') },
  uV10RimTint: { value: new THREE.Color('#ffebc2') },
};

export interface GhibliRimOptions {
  rimColor?: string;
  rimStrength?: number;
  rimPower?: number;
  triplanarScale?: number;
  /** Soft Zelda/Ghibli painterly sage-meadow + warm ivory stone ground variation */
  meadowGroundBlend?: boolean;
  /** Soft stepped Zelda Toon-PBR diffuse + luminous cool shadow tint (default true) */
  toonPbr?: boolean;
  /** Subtle sun-bleached edge/bevel highlight along architectural ridges (default 0.16) */
  edgeHighlight?: number;
}

/**
 * Shared GLSL snippet used identically by both the meadow ground shader AND the GPU Grass Sea!
 * Calibrated to calm Zelda Sky-Island × Ghibli botanical sage-emerald + warm ivory limestone
 * (strictly ZERO fluorescent neon green!).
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
  float nMacro = ghibliValueNoise(worldPos.xz * 0.24 + vec2(3.7, 9.2));
  float nMid   = ghibliValueNoise(worldPos.xz * 0.85 + vec2(11.4, -4.1));
  float nFine  = ghibliValueNoise(worldPos.xz * 2.35 + vec2(-6.3, 14.8));
  float fbm = nMacro * 0.56 + nMid * 0.30 + nFine * 0.14;

  // Harmonious Zelda TotK sage-meadow + warm sunlit ochre clover + pale ivory earth
  vec3 sunlitGoldSage = baseGrass * vec3(1.16, 1.12, 0.86);
  vec3 deepBotanical  = baseGrass * vec3(0.74, 0.84, 0.78);
  vec3 warmIvoryEarth = vec3(0.68, 0.62, 0.49) * (0.86 + 0.24 * nFine);
  vec3 warmLimestone  = vec3(0.78, 0.74, 0.64) * (0.88 + 0.20 * nMid);

  vec3 col = mix(deepBotanical, sunlitGoldSage, smoothstep(0.24, 0.78, fbm));
  float soilMask = smoothstep(0.69, 0.88, nMacro * 0.72 + nMid * 0.28);
  col = mix(col, warmIvoryEarth, soilMask * 0.42);
  float stoneMask = smoothstep(0.76, 0.92, ghibliValueNoise(worldPos.xz * 0.58 + vec2(-18.2, 7.5)));
  col = mix(col, warmLimestone, stoneMask * 0.28);
  return col;
}
`;

/**
 * Zelda: Tears of the Kingdom × Studio Ghibli Stylized Toon-PBR Shader Injection:
 * - Soft 2-band stepped painterly diffuse wrap (eliminates flat plastic Three.js PBR shading)
 * - Luminous cool blue-violet ambient shadow tint (never muddy gray-black!)
 * - Directional sunlit Fresnel rim light synced live to AtmosphereController sun vector
 * - Screen-space derivative architectural edge/bevel highlight (chalk-ivory ridge glint)
 * - Optional seamless world-space Triplanar projection (zero UV stretching on cylindrical islands)
 */
export function applyGhibliRimShader<T extends THREE.MeshStandardMaterial>(
  material: T,
  options: GhibliRimOptions = {}
): T {
  const {
    rimColor = '#ffebc2',
    rimStrength = 0.42,
    rimPower = 2.6,
    triplanarScale = 0,
    meadowGroundBlend = false,
    toonPbr = true,
    edgeHighlight = 0.15,
  } = options;

  const rimColVec = new THREE.Color(rimColor);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGhibliRimColor = { value: rimColVec };
    shader.uniforms.uGhibliRimStrength = { value: rimStrength };
    shader.uniforms.uGhibliRimPower = { value: rimPower };
    shader.uniforms.uTriplanarScale = { value: triplanarScale };
    shader.uniforms.uEdgeHighlight = { value: edgeHighlight };
    shader.uniforms.uV10SunDir = v10AtmosphereShaderUniforms.uV10SunDir;
    shader.uniforms.uV10SunColor = v10AtmosphereShaderUniforms.uV10SunColor;
    shader.uniforms.uV10ShadowTint = v10AtmosphereShaderUniforms.uV10ShadowTint;
    shader.uniforms.uV10RimTint = v10AtmosphereShaderUniforms.uV10RimTint;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGhibliWorldPos;
varying vec3 vGhibliWorldNormal;`
      )
      .replace(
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
uniform vec3 uV10SunDir;
uniform vec3 uV10SunColor;
uniform vec3 uV10ShadowTint;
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

    const toonPbrBlock = toonPbr
      ? `
vec3 gN = normalize(vGhibliWorldNormal);
vec3 gV = normalize(cameraPosition - vGhibliWorldPos);
float gNdotL = dot(gN, uV10SunDir);
// Soft 2-band Zelda Toon-PBR light wrap: warm crisp sunlit crest + luminous cool blue-violet shadow!
float gBand1 = smoothstep(-0.22, 0.28, gNdotL);
float gBand2 = smoothstep(0.42, 0.78, gNdotL);
float gLitFactor = gBand1 * 0.74 + gBand2 * 0.26;

// Gently lift deep shadows into luminous painterly azure-violet (kills muddy black crevices!)
float gShadowMask = (1.0 - gBand1) * 0.34;
gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * (0.72 + uV10ShadowTint * 0.65) + uV10ShadowTint * 0.055, gShadowMask);

// Subtle warm sunlit wrap on lit planes
gl_FragColor.rgb *= mix(vec3(0.95, 0.96, 1.02), vec3(1.03, 1.01, 0.96), gLitFactor);

// Architectural stone bevel & ridge edge-wear glint (screen-space normal curvature proxy!)
vec3 dNdx = dFdx(gN);
vec3 dNdy = dFdy(gN);
float edgeCurv = clamp((length(dNdx) + length(dNdy)) * 1.15, 0.0, 1.0);
float topFacing = smoothstep(0.35, 0.85, gN.y);
gl_FragColor.rgb += uV10SunColor * (edgeCurv * (0.45 + 0.55 * gBand1) * uEdgeHighlight + topFacing * gBand2 * 0.035);

// Sun-aligned Fresnel rim glow (only along sunlit silhouette edges — zero plastic wrap!)
float gRim = pow(1.0 - clamp(dot(gN, gV), 0.0, 1.0), uGhibliRimPower);
float gSunGate = smoothstep(-0.35, 0.65, gNdotL) * 0.72 + 0.28;
vec3 gFinalRimCol = mix(uGhibliRimColor, uV10RimTint, 0.45);
gl_FragColor.rgb += gFinalRimCol * (gRim * gSunGate * uGhibliRimStrength * 0.72);`
      : `
vec3 gN = normalize(vGhibliWorldNormal);
vec3 gV = normalize(cameraPosition - vGhibliWorldPos);
float gRim = pow(1.0 - clamp(dot(gN, gV), 0.0, 1.0), uGhibliRimPower);
float gSunGate = clamp(dot(gN, uV10SunDir) * 0.5 + 0.5, 0.0, 1.0);
gl_FragColor.rgb += uGhibliRimColor * (gRim * gSunGate * uGhibliRimStrength * 0.65);`;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `${toonPbrBlock}
#include <dithering_fragment>`
    );
  };

  material.customProgramCacheKey = () =>
    `v10-zelda-toon-${rimColor}-${rimStrength.toFixed(2)}-${triplanarScale.toFixed(2)}-${meadowGroundBlend ? 'mb' : 'std'}-${toonPbr ? 'tp' : 'rm'}-${edgeHighlight.toFixed(2)}`;
  material.needsUpdate = true;
  return material;
}
