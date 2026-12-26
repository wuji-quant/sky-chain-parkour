import { AltitudeZone } from '../physics/constants';

/**
 * Pure Web Audio API procedural sound synthesizer (zero external audio files).
 * Generates altitude-reactive sunset wind, material footsteps, crisp jumps/landings,
 * metallic iron chain clinks/strain, updraft rush, crumble rattles, and Ghibli chimes.
 */
class ProceduralSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Ambient wind nodes
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private updraftGain: GainNode | null = null;
  private updraftFilter: BiquadFilterNode | null = null;

  private muted = false;
  private unlocked = false;
  private lastChainSoundTime = 0;
  private lastStepTime = 0;

  unlock(): void {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.72;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Create reusable 3-second pink-ish noise buffer
      const sampleRate = ctx.sampleRate;
      const len = sampleRate * 3;
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
        b6 = white * 0.115926;
      }
      this.noiseBuffer = buf;

      // Continuous sunset altitude wind bed
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 320;
      windFilter.Q.value = 1.6;

      // Gentle slow wind gust LFO
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.14;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 110;
      lfo.connect(lfoDepth);
      lfoDepth.connect(windFilter.frequency);
      lfo.start();

      const windGain = ctx.createGain();
      windGain.gain.value = 0.07;

      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();

      this.windFilter = windFilter;
      this.windGain = windGain;

      // Continuous updraft rush channel (faded in smoothly when inside wind column)
      const upSrc = ctx.createBufferSource();
      upSrc.buffer = buf;
      upSrc.loop = true;
      const upFilter = ctx.createBiquadFilter();
      upFilter.type = 'bandpass';
      upFilter.frequency.value = 820;
      upFilter.Q.value = 2.8;
      const upGain = ctx.createGain();
      upGain.gain.value = 0.0;
      upSrc.connect(upFilter);
      upFilter.connect(upGain);
      upGain.connect(master);
      upSrc.start();

      this.updraftFilter = upFilter;
      this.updraftGain = upGain;

      this.unlocked = true;
    } catch {
      // Ignore audio init issues in headless contexts
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.05);
    }
  }

  updateAmbience(altitude: number, speed: number, inUpdraft: boolean): void {
    if (!this.ctx || !this.windFilter || !this.windGain || !this.updraftGain || !this.updraftFilter) return;
    const now = this.ctx.currentTime;
    const altNorm = Math.min(1, Math.max(0, altitude / 660));
    const targetFreq = 260 + altNorm * 560 + Math.min(speed * 18, 160);
    const targetGain = 0.055 + altNorm * 0.09 + Math.min(speed * 0.004, 0.04);

    this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.25);
    this.windGain.gain.setTargetAtTime(targetGain, now, 0.25);

    this.updraftGain.gain.setTargetAtTime(inUpdraft ? 0.22 : 0.0, now, 0.12);
    this.updraftFilter.frequency.setTargetAtTime(inUpdraft ? 980 : 620, now, 0.15);
  }

  playFootstep(zone: AltitudeZone): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastStepTime < 0.24) return;
    this.lastStepTime = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (zone === 'tundra') {
      filter.type = 'bandpass';
      filter.frequency.value = 1100 + Math.random() * 350;
      filter.Q.value = 0.9;
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    } else if (zone === 'snowpeak') {
      // Crisp alpine snow crunch
      filter.type = 'bandpass';
      filter.frequency.value = 2100 + Math.random() * 420;
      filter.Q.value = 0.85;
      gain.gain.setValueAtTime(0.085, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    } else if (zone === 'celestial') {
      filter.type = 'bandpass';
      filter.frequency.value = 1650 + Math.random() * 300;
      filter.Q.value = 2.2;
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    } else {
      filter.type = 'highpass';
      filter.frequency.value = 720 + Math.random() * 260;
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    }

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.09);
  }

  playJump(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(430, now + 0.11);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playDoubleJump(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Crisp cloud-step airy whoosh + shimmering pentatonic chime
    const notes = [587.33, 880.0]; // D5 -> A5
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.12, t + 0.14);
      gain.gain.setValueAtTime(0.085, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.19);
    });
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(1400, now);
      flt.frequency.exponentialRampToValueAtTime(2600, now + 0.14);
      flt.Q.value = 1.8;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      src.connect(flt);
      flt.connect(g);
      g.connect(this.masterGain);
      src.start(now, Math.random() * 1.2, 0.16);
    }
  }

  playBoostRing(chainIdx = 0): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const pitchMult = 1 + Math.min(3, chainIdx) * 0.14;
    const notes = [523.25 * pitchMult, 783.99 * pitchMult, 1046.5 * pitchMult];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.038;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.095, t);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.28);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.30);
    });
  }

  playLaunchPad(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.22);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.29);
  }

  playBounce(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.18);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  playLand(impactSpeed: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const strength = Math.min(1, Math.max(0.2, Math.abs(impactSpeed) / 18));
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115 + strength * 25, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    gain.gain.setValueAtTime(0.14 * strength, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playChainTension(tension: number, hoisting: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const minInterval = hoisting ? 0.13 : 0.24;
    if (now - this.lastChainSoundTime < minInterval) return;
    this.lastChainSoundTime = now;

    // Metallic FM clink + taut winch ratchet harmonics
    const baseFreq = (hoisting ? 1320 : 1120) + tension * 560 + (Math.random() - 0.5) * 140;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = hoisting ? 'sawtooth' : 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(baseFreq, now);
    if (hoisting) {
      osc1.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, now + 0.09);
    }
    osc2.frequency.setValueAtTime(baseFreq * 2.41, now);

    const vol = Math.min(0.11, 0.03 + tension * 0.08);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + (hoisting ? 0.11 : 0.14));

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.masterGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.15);
    osc2.stop(now + 0.15);
  }

  playCrumbleRumble(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(240, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random(), 0.38);
  }

  playCheckpointChime(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6 pentatonic bell
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.085, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.72);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  }

  playSummitFanfare(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = [392.0, 523.25, 659.25, 783.99, 987.77, 1318.51]; // Warm Ghibli Cmaj9 arpeggio
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 1.8);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 1.85);
    });
  }
}

export const soundEngine = new ProceduralSoundEngine();
