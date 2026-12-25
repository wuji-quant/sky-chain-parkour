import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { applyGhibliRimShader, foliageWindTimeUniform } from '../graphics/ghibliMaterials';
import { runtimeRef } from '../store/gameStore';

/**
 * 1. Colossal Ancient Shattered Sky Ring / Monumental Arch emerging from the distant cloud sea.
 * Pure visual mega-landmark (zero collision) creating dramatic Ghibli / Castle-in-the-Sky scale!
 */
function ColossalAncientSkyRing() {
  const shardsRef = useRef<THREE.Group>(null);

  const { ringMat, goldMat } = useMemo(() => {
    const rm = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#8a7e8f',
        roughness: 0.88,
        metalness: 0.06,
      }),
      { rimColor: '#ffba73', rimStrength: 0.72, rimPower: 2.2 }
    );
    const gm = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#f2c166',
        emissive: '#d68224',
        emissiveIntensity: 0.48,
        roughness: 0.35,
        metalness: 0.65,
      }),
      { rimColor: '#fff0a8', rimStrength: 0.8 }
    );
    return { ringMat: rm, goldMat: gm };
  }, []);

  useFrame((state) => {
    if (!shardsRef.current) return;
    const t = state.clock.elapsedTime;
    shardsRef.current.children.forEach((child, idx) => {
      child.position.y += Math.sin(t * 0.55 + idx * 1.3) * 0.004;
      child.rotation.z = Math.sin(t * 0.25 + idx) * 0.08;
    });
  });

  return (
    <group position={[-66, 26, -172]} rotation={[0.08, 0.36, -0.06]} scale={0.78} name="colossal-sky-ring">
      {/* Main broken monumental stone torus arc (255 deg) */}
      <mesh material={ringMat}>
        <torusGeometry args={[48, 4.6, 12, 42, Math.PI * 1.42]} />
      </mesh>
      {/* Inner recessed gilded runic band */}
      <mesh material={goldMat}>
        <torusGeometry args={[43.4, 0.85, 8, 38, Math.PI * 1.36]} />
      </mesh>
      {/* Monumental twin gate piers anchoring into cloud sea */}
      <mesh position={[-44, -28, 0]} material={ringMat}>
        <cylinderGeometry args={[5.4, 7.6, 56, 10]} />
      </mesh>
      <mesh position={[44, -26, 0]} material={ringMat}>
        <cylinderGeometry args={[5.0, 7.2, 52, 10]} />
      </mesh>
      {/* Levitating shattered keystone chunks drifting in the upper break */}
      <group ref={shardsRef}>
        <mesh position={[-14, 46, 2]} rotation={[0.4, 0.3, 0.2]} material={ringMat}>
          <dodecahedronGeometry args={[4.4, 0]} />
        </mesh>
        <mesh position={[8, 52, -3]} rotation={[0.2, 0.8, -0.3]} material={ringMat}>
          <dodecahedronGeometry args={[3.4, 0]} />
        </mesh>
        <mesh position={[26, 44, 1]} rotation={[0.5, -0.4, 0.1]} material={ringMat}>
          <dodecahedronGeometry args={[3.9, 0]} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * 2. Giant Distant Floating Sky Continent pouring a Shader-Animated Luminous Sky Waterfall
 * directly down into the sunset cloud sea!
 */
function DistantWaterfallContinent() {
  const waterMat = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWaterTop: { value: new THREE.Color('#8be6ff') },
        uWaterSun: { value: new THREE.Color('#ffe8b8') },
        uMistColor: { value: new THREE.Color('#ffd3a8') },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uWaterTop;
        uniform vec3 uWaterSun;
        uniform vec3 uMistColor;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          // Rapidly cascading vertical ribbons + turbulent foam streaks
          float flow1 = noise(vec2(vUv.x * 16.0, vUv.y * 7.0 + uTime * 2.4));
          float flow2 = noise(vec2(vUv.x * 32.0 + 3.1, vUv.y * 14.0 + uTime * 3.8));
          float foam = smoothstep(0.42, 0.82, flow1 * 0.6 + flow2 * 0.4);

          // Soft side & bottom dissolution into mist
          float edgeX = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
          float topFade = smoothstep(1.0, 0.90, vUv.y);
          float bottomMist = smoothstep(0.0, 0.28, vUv.y);

          vec3 col = mix(uWaterTop, uWaterSun, foam * 0.72 + (1.0 - vUv.y) * 0.35);
          col = mix(uMistColor, col, bottomMist);

          float alpha = edgeX * topFade * (0.48 + foam * 0.44) * smoothstep(0.0, 0.14, vUv.y);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }, []);

  const mistMat = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0, 'rgba(255, 240, 218, 0.78)');
    grad.addColorStop(0.5, 'rgba(255, 216, 178, 0.36)');
    grad.addColorStop(1, 'rgba(255, 210, 170, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    return new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }, []);

  const rockMat = useMemo(
    () =>
      applyGhibliRimShader(
        new THREE.MeshStandardMaterial({ color: '#6b6575', roughness: 0.92, flatShading: true }),
        { rimColor: '#ffbf78', rimStrength: 0.65 }
      ),
    []
  );
  const meadowMat = useMemo(
    () =>
      applyGhibliRimShader(
        new THREE.MeshStandardMaterial({ color: '#538a55', roughness: 0.86 }),
        { rimColor: '#ffe08a', rimStrength: 0.55 }
      ),
    []
  );

  const mistRef = useRef<THREE.Group>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    waterMat.uniforms.uTime.value = t;
    if (mistRef.current) {
      mistRef.current.children.forEach((m, idx) => {
        const s = 1.0 + Math.sin(t * 0.9 + idx * 1.4) * 0.16;
        m.scale.set(s, s, 1);
      });
    }
  });

  return (
    <group position={[68, 54, -170]} rotation={[0, -0.52, 0]} scale={0.82} name="distant-waterfall-continent">
      {/* Upper verdant floating continent cap */}
      <mesh position={[0, 2, 0]} material={meadowMat}>
        <cylinderGeometry args={[34, 30, 6.5, 11]} />
      </mesh>
      {/* Dramatic faceted rocky crag underside */}
      <mesh position={[0, -24, 0]} rotation={[Math.PI, 0.4, 0]} material={rockMat}>
        <coneGeometry args={[32, 46, 9]} />
      </mesh>
      {/* Satellite crag peaks on top */}
      <mesh position={[12, 14, -8]} material={rockMat}>
        <coneGeometry args={[12, 22, 7]} />
      </mesh>
      <mesh position={[-10, 11, -12]} material={rockMat}>
        <coneGeometry args={[9, 17, 7]} />
      </mesh>

      {/* Primary Shader-Animated Sky Waterfall pouring 118m down into clouds */}
      <mesh position={[-4, -56, 29.5]} material={waterMat}>
        <planeGeometry args={[12.5, 118, 1, 1]} />
      </mesh>
      {/* Secondary thinner cascade ribbon beside main falls */}
      <mesh position={[11, -48, 27]} material={waterMat}>
        <planeGeometry args={[5.5, 96, 1, 1]} />
      </mesh>

      {/* Billowing waterfall mist clouds at plunge zone */}
      <group ref={mistRef} position={[0, -106, 30]}>
        {[
          [-6, 0, 0, 26],
          [6, 4, 2, 22],
          [0, -4, -2, 30],
        ].map(([mx, my, mz, sz], idx) => (
          <mesh key={idx} position={[mx, my, mz]} material={mistMat}>
            <planeGeometry args={[sz, sz * 0.72]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/**
 * 3. Distant Giant Silhouetted Sky Windmill Spire turning slowly against the sunset horizon.
 */
function DistantGiantWindmillSpire() {
  const bladesRef = useRef<THREE.Group>(null);
  const { towerMat, sailMat } = useMemo(() => {
    const tm = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#695f72', roughness: 0.9, flatShading: true }),
      { rimColor: '#ffc27d', rimStrength: 0.62 }
    );
    const sm = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#f5e1c0', roughness: 0.8, side: THREE.DoubleSide }),
      { rimColor: '#ffe8a8', rimStrength: 0.7 }
    );
    return { towerMat: tm, sailMat: sm };
  }, []);

  useFrame((state) => {
    if (bladesRef.current) {
      bladesRef.current.rotation.z = -state.clock.elapsedTime * 0.22;
    }
  });

  return (
    <group position={[-126, 138, 72]} rotation={[0, 1.05, 0]} name="distant-giant-windmill">
      {/* Floating rocky island spire */}
      <mesh position={[0, -24, 0]} rotation={[Math.PI, 0, 0]} material={towerMat}>
        <coneGeometry args={[20, 44, 8]} />
      </mesh>
      {/* Tall tapering windmill tower */}
      <mesh position={[0, 16, 0]} material={towerMat}>
        <cylinderGeometry args={[4.4, 7.2, 34, 9]} />
      </mesh>
      <mesh position={[0, 36, 0]} material={towerMat}>
        <coneGeometry args={[5.4, 9, 9]} />
      </mesh>
      {/* Massive slow-turning 4-sail rotor */}
      <group ref={bladesRef} position={[0, 29, 5.4]}>
        {[0, 1, 2, 3].map((k) => (
          <group key={k} rotation={[0, 0, (k * Math.PI) / 2]}>
            <mesh position={[0, 13, 0]} material={towerMat}>
              <boxGeometry args={[0.9, 26, 0.7]} />
            </mesh>
            <mesh position={[2.2, 14.5, 0.2]} material={sailMat}>
              <planeGeometry args={[4.4, 21]} />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

/**
 * 4. Flock of 44 Gliding White Sky Birds circling across sunbeams in 1 GPU InstancedMesh Draw Call!
 * Tracks vertically near the player's climbing altitude so the sky feels alive from 0m to 663m+.
 */
function GlidingSkyBirdFlock() {
  const instRef = useRef<THREE.InstancedMesh>(null);
  const count = 44;

  const { birdGeom, birdMat, orbits } = useMemo(() => {
    // Sculpted V-wing stylized gull/crane silhouette (4 triangles, wings flap via vertex shader!)
    const pos = new Float32Array([
      // Left wing
      0.0, 0.0, 0.22,
      -0.85, 0.06, -0.14,
      0.0, 0.0, -0.32,
      // Right wing
      0.0, 0.0, 0.22,
      0.0, 0.0, -0.32,
      0.85, 0.06, -0.14,
      // Tail feather
      0.0, 0.0, -0.28,
      -0.16, 0.0, -0.58,
      0.16, 0.0, -0.58,
    ]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#fff7eb') },
        uRim: { value: new THREE.Color('#ffd38a') },
      },
      vertexShader: `
        uniform float uTime;
        varying float vWing;
        void main() {
          vec3 p = position;
          float wingSpan = abs(p.x);
          vWing = wingSpan;
          // Per-instance unique flap phase derived from world translation column of instanceMatrix
          float phase = instanceMatrix[3][0] * 0.31 + instanceMatrix[3][2] * 0.27;
          p.y += sin(uTime * 5.2 + phase) * wingSpan * 0.34;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uRim;
        varying float vWing;
        void main() {
          vec3 col = mix(uColor, uRim, clamp(vWing * 0.65, 0.0, 1.0));
          gl_FragColor = vec4(col, 0.94);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
    });

    let s = 8821;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    const orb = Array.from({ length: count }, () => ({
      radius: 26 + rand() * 68,
      speed: (0.14 + rand() * 0.16) * (rand() > 0.35 ? 1 : -1),
      phase: rand() * Math.PI * 2,
      relY: -12 + rand() * 56,
      scale: 0.72 + rand() * 0.65,
      bobFreq: 0.5 + rand() * 0.7,
    }));

    return { birdGeom: g, birdMat: mat, orbits: orb };
  }, []);

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    birdMat.uniforms.uTime.value = t;
    foliageWindTimeUniform.value = t; // Tick shared foliage wind clock once per frame!

    const inst = instRef.current;
    if (!inst) return;
    const baseAlt = runtimeRef.focusAltitudeY;

    for (let i = 0; i < count; i++) {
      const o = orbits[i];
      const ang = t * o.speed + o.phase;
      const x = Math.cos(ang) * o.radius;
      const z = Math.sin(ang) * o.radius;
      const y = baseAlt + o.relY + Math.sin(t * o.bobFreq + o.phase) * 2.2;

      // Tangent heading along flight circle
      const vx = -Math.sin(ang) * o.speed;
      const vz = Math.cos(ang) * o.speed;
      const yaw = Math.atan2(vx, vz);

      dummy.position.set(x, y, z);
      dummy.rotation.set(0, yaw, o.speed > 0 ? 0.16 : -0.16);
      dummy.scale.setScalar(o.scale);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  useEffect(() => {
    return () => {
      birdGeom.dispose();
      birdMat.dispose();
    };
  }, [birdGeom, birdMat]);

  return (
    <instancedMesh
      ref={instRef}
      args={[birdGeom, birdMat, count]}
      frustumCulled={false}
      name="gliding-sky-birds"
    />
  );
}

/**
 * 5. Volumetric Crepuscular God Rays (diagonal golden sunbeam shafts slanting from the sunset sun).
 * Lightweight additive GLSL curtains with soft longitudinal & radial fade — zero hard edges!
 */
function VolumetricGodRays() {
  const groupRef = useRef<THREE.Group>(null);

  const rayMat = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#ffe09e') },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          // Soft fade at top, bottom, and grazing cylinder silhouette edges
          float edgeSoft = pow(abs(dot(vNormalV, vViewDir)), 1.65);
          float vertFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.42, vUv.y);
          float shimmer = 0.78 + 0.22 * sin(uTime * 0.65 + vUv.x * 12.56);
          float alpha = edgeSoft * vertFade * shimmer * 0.145;
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
  }, []);

  const rays = useMemo(
    () => [
      { pos: [-26, 36, -86] as [number, number, number], rTop: 4.8, rBot: 16, h: 135 },
      { pos: [14, 34, -74] as [number, number, number], rTop: 4.2, rBot: 14, h: 125 },
      { pos: [48, 46, -98] as [number, number, number], rTop: 6.5, rBot: 20, h: 150 },
      { pos: [-54, 40, -110] as [number, number, number], rTop: 5.5, rBot: 18, h: 140 },
      { pos: [28, 22, -46] as [number, number, number], rTop: 3.4, rBot: 11, h: 98 },
    ],
    []
  );

  useFrame((state) => {
    rayMat.uniforms.uTime.value = state.clock.elapsedTime;
    if (groupRef.current) {
      // Smoothly follow climber altitude so golden sunbeams slant through every biome!
      const targetY = runtimeRef.focusAltitudeY;
      groupRef.current.position.y = THREE.MathUtils.lerp(groupRef.current.position.y, targetY, 0.04);
    }
  });

  useEffect(() => () => rayMat.dispose(), [rayMat]);

  return (
    <group ref={groupRef} name="volumetric-god-rays">
      {rays.map((r, idx) => (
        <mesh key={idx} position={r.pos} rotation={[0.42, 0.18, 0.36]} material={rayMat}>
          <cylinderGeometry args={[r.rTop, r.rBot, r.h, 14, 1, true]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * 6. High-Altitude Celestial Twilight Starfield fading in seamlessly above 420m!
 */
function HighAltitudeStarfield() {
  const matRef = useRef<THREE.PointsMaterial>(null);
  const groupRef = useRef<THREE.Group>(null);

  const { geom, starTex } = useMemo(() => {
    const count = 420;
    const pos = new Float32Array(count * 3);
    let s = 9041;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < count; i++) {
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(0.18 + rand() * 0.82); // Upper hemisphere sky dome
      const r = 420 + rand() * 140;
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      pos[i * 3 + 1] = Math.cos(phi) * r;
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255, 252, 232, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 236, 196, 0.72)');
    grad.addColorStop(1, 'rgba(255, 224, 180, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    return { geom: g, starTex: tex };
  }, []);

  useFrame(() => {
    const alt = runtimeRef.focusAltitudeY;
    if (groupRef.current) {
      groupRef.current.position.y = alt;
    }
    if (matRef.current) {
      const vis = THREE.MathUtils.clamp((alt - 410) / 140, 0, 1);
      matRef.current.opacity = vis * 0.88;
      matRef.current.visible = vis > 0.02;
    }
  });

  useEffect(() => {
    return () => {
      geom.dispose();
      starTex.dispose();
    };
  }, [geom, starTex]);

  return (
    <group ref={groupRef} name="celestial-starfield">
      <points geometry={geom} frustumCulled={false}>
        <pointsMaterial
          ref={matRef}
          map={starTex}
          color="#fff4d4"
          size={4.5}
          sizeAttenuation
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
}

/**
 * Complete Cinema-Grade Distant Vista & Atmospheric Drama Pack (Zero Physics Overhead).
 */
export function EpicVistas() {
  return (
    <group name="epic-cinema-vistas">
      <ColossalAncientSkyRing />
      <DistantWaterfallContinent />
      <DistantGiantWindmillSpire />
      <GlidingSkyBirdFlock />
      <VolumetricGodRays />
      <HighAltitudeStarfield />
    </group>
  );
}
