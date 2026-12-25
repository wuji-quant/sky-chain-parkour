import * as THREE from 'three';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';

const ROWS = 7; // 6 flexible vertical segments!
const COLS = 5; // 4 horizontal fabric strips for natural curved wrap & lateral ripple!
const SEG_LEN = 0.118; // Total cloak length ~0.71m from shoulder collar down past waist

export interface SoftCapeUpdateInput {
  horizSpeed: number;
  vy: number;
  grounded: boolean;
  turnRate: number;
  time: number;
  dt: number;
  seedOffset: number;
}

/**
 * 6-Segment Flexible Spring-Bone Cloth Cape (`SoftCapeController`):
 * - Replaces the rigid 3-bone slab with a 7×5 (6 vertical segments!) tapered billowing cloak mesh.
 * - Driven at 60Hz by a real 6-node Spring-Bone / angular-velocity chain reacting dynamically to:
 *   1) Running airflow drag (lifting & rippling behind the character in a travelling S-wave)
 *   2) Jump ascent downward lag & high-speed fall upward billow
 *   3) Turning centrifugal sideways swing (`turnRate`)
 *   4) Strict back-body & leather-backpack anti-clipping clearance envelope (`z <= -minClearZ(row)`)
 * - Zero heap allocations inside `update()` -> silky 60 FPS!
 */
export class SoftCapeController {
  readonly mesh: THREE.Mesh;
  private geom: THREE.BufferGeometry;
  private mat: THREE.MeshStandardMaterial;

  // Per-row 2D spring-bone angular state (pitch backward away from spine + lateral centrifugal swing)
  private pitch = new Float32Array(ROWS);
  private pitchVel = new Float32Array(ROWS);
  private sway = new Float32Array(ROWS);
  private swayVel = new Float32Array(ROWS);

  // Pre-allocated spine centerline arrays (local to Chest bone!)
  private spineX = new Float32Array(ROWS);
  private spineY = new Float32Array(ROWS);
  private spineZ = new Float32Array(ROWS);

  constructor(capeHex: string, rimHex: string) {
    const vertCount = ROWS * COLS;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let r = 0; r < ROWS; r++) {
      const v = r / (ROWS - 1);
      for (let c = 0; c < COLS; c++) {
        const u = c / (COLS - 1);
        const idx = r * COLS + c;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = 1 - v;
      }
    }

    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS - 1; c++) {
        const a = r * COLS + c;
        const b = a + 1;
        const d = (r + 1) * COLS + c;
        const e = d + 1;
        indices.push(a, d, b, b, d, e);
      }
    }

    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geom.setIndex(indices);

    this.mat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: capeHex,
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
      { rimColor: rimHex, rimStrength: 0.62, rimPower: 2.2 }
    );

    this.mesh = new THREE.Mesh(this.geom, this.mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'soft-spring-cape';

    // Initialize hanging rest angles gracefully behind shoulders & backpack
    for (let r = 0; r < ROWS; r++) {
      this.pitch[r] = 0.22 + r * 0.03;
      this.sway[r] = 0;
    }
    this.rebuildVertices(0, 0, 0);
  }

  update(inp: SoftCapeUpdateInput): void {
    const dt = Math.min(inp.dt, 0.04);
    const t = inp.time + inp.seedOffset;

    // 1. Compute physical aerodynamic forces in character-local Chest space (+Z forward, -Z back)
    const runAir = Math.min(1.25, inp.horizSpeed * 0.135);
    // Falling fast pushes air UP underneath the cloak, billowing it dramatically outward & high!
    const fallLift = !inp.grounded && inp.vy < -1.2 ? Math.min(1.15, (-inp.vy - 1.2) * 0.075) : 0;
    // Jumping upward drags cloak downward slightly close to legs
    const risePull = !inp.grounded && inp.vy > 1.5 ? Math.min(0.32, inp.vy * 0.028) : 0;
    // Centrifugal sideways whip during turns!
    const turnForce = THREE.MathUtils.clamp(-inp.turnRate * 0.16, -0.68, 0.68);

    const windSpeed = 5.4 + inp.horizSpeed * 0.95 + fallLift * 5.0;

    // Row 0 is anchored firmly at shoulder clasp collar
    this.pitch[0] = 0.26;
    this.sway[0] = 0;

    // 2. Integrate 6-segment chained spring-bone harmonics with progressive wave phase lag!
    for (let r = 1; r < ROWS; r++) {
      const frac = r / (ROWS - 1); // 0.16 .. 1.0
      const phaseLag = r * 0.68;

      // Travelling cloth flutter wave grows in amplitude toward the free bottom hem!
      const flutterPitch =
        Math.sin(t * windSpeed - phaseLag) * (0.06 + runAir * 0.24 + fallLift * 0.34) * (0.4 + frac * 0.95);
      const flutterSway =
        Math.cos(t * (windSpeed * 0.68) - phaseLag * 0.9) * (0.045 + runAir * 0.16 + fallLift * 0.24) * frac;

      // Target angle inherits parent chain bend + aerodynamic lift + gravity restore!
      const parentPitch = this.pitch[r - 1];
      const targetPitch = THREE.MathUtils.clamp(
        parentPitch * 0.78 + (0.14 + runAir * 0.64 + fallLift * 0.85 - risePull * 0.35) * (0.55 + frac * 0.65) + flutterPitch,
        0.12,
        1.48
      );

      const parentSway = this.sway[r - 1];
      const targetSway = THREE.MathUtils.clamp(
        parentSway * 0.82 + turnForce * (0.35 + frac * 0.85) + flutterSway,
        -0.78,
        0.78
      );

      // Spring-damper solver (softer toward lower hem for genuine silky cloth inertia!)
      const stiffness = THREE.MathUtils.lerp(42.0, 22.0, frac);
      const damping = THREE.MathUtils.lerp(8.8, 5.4, frac);

      const pAcc = (targetPitch - this.pitch[r]) * stiffness - this.pitchVel[r] * damping;
      this.pitchVel[r] += pAcc * dt;
      this.pitch[r] = THREE.MathUtils.clamp(this.pitch[r] + this.pitchVel[r] * dt, 0.1, 1.55);

      const sAcc = (targetSway - this.sway[r]) * stiffness - this.swayVel[r] * damping;
      this.swayVel[r] += sAcc * dt;
      this.sway[r] = THREE.MathUtils.clamp(this.sway[r] + this.swayVel[r] * dt, -0.85, 0.85);
    }

    this.rebuildVertices(t, windSpeed, runAir + fallLift);
  }

  private rebuildVertices(t: number, windSpeed: number, rippleAmp: number): void {
    // Anchor top clasp cleanly behind Chest shoulder collar (`Chest` at world y=1.16m, collar y=+0.135m)
    let cx = 0;
    let cy = 0.135;
    let cz = -0.175;

    this.spineX[0] = cx;
    this.spineY[0] = cy;
    this.spineZ[0] = cz;

    for (let r = 1; r < ROWS; r++) {
      const pAng = this.pitch[r]; // radians tilted backward (-Z) from straight down (-Y)
      const sAng = this.sway[r]; // lateral swing along X

      const dx = Math.sin(sAng) * SEG_LEN;
      const dy = -Math.cos(pAng) * Math.cos(sAng * 0.6) * SEG_LEN;
      const dz = -Math.sin(pAng) * SEG_LEN;

      cx += dx;
      cy += dy;
      cz += dz;

      // Strict back-body, scarf tail & leather backpack anti-clipping clearance envelope
      const inPackZone = cy > -0.40 ? 1.0 : THREE.MathUtils.clamp((cy + 0.58) / 0.18, 0, 1);
      const minBackZ = -(0.22 + inPackZone * 0.148);
      if (cz > minBackZ) {
        cz = minBackZ;
      }

      this.spineX[r] = cx;
      this.spineY[r] = cy;
      this.spineZ[r] = cz;
    }

    const posAttr = this.geom.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;

    for (let r = 0; r < ROWS; r++) {
      const v = r / (ROWS - 1);
      // Graceful tapered cloak silhouette: snug around collar (0.21m half-width), billowing wide at hem (0.37m)
      const halfW = THREE.MathUtils.lerp(0.205, 0.375, Math.pow(v, 0.85));
      const sx = this.spineX[r];
      const sy = this.spineY[r];
      const sz = this.spineZ[r];

      for (let c = 0; c < COLS; c++) {
        const uNorm = (c / (COLS - 1)) * 2 - 1; // -1 .. +1 left to right
        const edgeAbs = Math.abs(uNorm);
        // Collar wraps gently forward around shoulders at top, opens into billowing arch with dynamic ripples at hem!
        const shoulderWrapZ = (1 - v) * edgeAbs * edgeAbs * 0.085;
        const archCupZ = v * edgeAbs * edgeAbs * 0.045;
        // Subtle twin hem ripple across fabric width for silky non-planar wave look!
        const edgeRipple =
          Math.sin(t * (windSpeed * 1.15) - r * 0.72 + uNorm * 2.4) * (0.012 + rippleAmp * 0.028) * v * edgeAbs;
        // Classic subtle swallowtail / notched adventurer hem curve
        const hemLiftY = v > 0.75 ? (1 - edgeAbs * edgeAbs) * 0.032 * ((v - 0.75) / 0.25) : 0;

        const idx = (r * COLS + c) * 3;
        arr[idx] = sx + uNorm * halfW;
        arr[idx + 1] = sy + hemLiftY;
        arr[idx + 2] = sz + shoulderWrapZ - archCupZ + edgeRipple;
      }
    }

    posAttr.needsUpdate = true;
    this.geom.computeVertexNormals();
  }

  dispose(): void {
    this.geom.dispose();
    this.mat.dispose();
  }
}
