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
  private volume = 0.85;
  private unlocked = false;
  private lastChainSoundTime = 0;
  private lastStepTime = 0;
  private lastHeartbeatTime = 0;
  private lastUiClickTime = 0;

  unlock(): void {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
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
      master.gain.value = this.muted ? 0 : 0.72 * this.volume;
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
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore audio init issues in headless contexts
    }
  }

  setVolume(vol: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(vol) ? vol : 0.85));
    this.volume = clamped;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72 * clamped, this.ctx.currentTime, 0.04);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72 * this.volume, this.ctx.currentTime, 0.05);
    }
  }

  setSuspended(suspended: boolean): void {
    if (!this.ctx || !this.unlocked) return;
    if (suspended) {
      if (this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } else if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  silenceAmbience(): void {
    if (!this.ctx || !this.windGain || !this.updraftGain) return;
    const now = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0, now, 0.12);
    this.updraftGain.gain.setTargetAtTime(0, now, 0.12);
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
      const t = now + idx * 0.105;
      const osc = this.ctx.createOscillator();
      const shimmer = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const shimmerGain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(freq * 2, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 1.85);

      shimmerGain.gain.setValueAtTime(0.0001, t);
      shimmerGain.gain.linearRampToValueAtTime(0.032, t + 0.06);
      shimmerGain.gain.exponentialRampToValueAtTime(0.0005, t + 1.45);

      osc.connect(gain);
      shimmer.connect(shimmerGain);
      gain.connect(this.masterGain);
      shimmerGain.connect(this.masterGain);

      osc.start(t);
      shimmer.start(t);
      osc.stop(t + 1.9);
      shimmer.stop(t + 1.5);
    });
  }

  playUiClick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastUiClickTime < 0.035) return;
    this.lastUiClickTime = now;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.038);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.046);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playCountdownTick(final = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    if (final) {
      const notes = [880, 1318.51];
      notes.forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const start = now + idx * 0.055;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.11, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.36);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + 0.38);
      });
      return;
    }

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  playChaseHeartbeat(intensity: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const clamped = Math.min(1, Math.max(0, Number.isFinite(intensity) ? intensity : 0));
    if (clamped < 0.08) return;

    const now = this.ctx.currentTime;
    const interval = 0.92 - clamped * 0.52; // 0.92s -> 0.40s as threat closes in
    if (now - this.lastHeartbeatTime < interval) return;
    this.lastHeartbeatTime = now;

    const triggerBeat = (offset: number, peakGain: number, startHz: number) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.11);
      gain.gain.setValueAtTime(0.0008, t0);
      gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.14);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    };

    const strength = 0.055 + clamped * 0.125;
    triggerBeat(0, strength, 72);
    triggerBeat(0.135, strength * 0.72, 62);
  }

  playMatchFound(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [659.25, 830.61, 987.77, 1318.51]; // E5 G#5 B5 E6 luminous chime
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0008, t0);
      gain.gain.linearRampToValueAtTime(0.095, t0 + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.48);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.5);
    });
  }
}

export const soundEngine = new ProceduralSoundEngine();
