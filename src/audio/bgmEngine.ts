import { soundEngine } from './soundEngine';
import { resolveAssetUrl } from '../platform/platformAdapter';

export type BgmTrackId = 'bgm_sky_meadow' | 'bgm_cloud_ascent' | 'bgm_celestial_summit';

export interface AudioDebugState {
  unlocked: boolean;
  contextState: AudioContextState | 'uninitialized';
  currentTrack: BgmTrackId | null;
  targetTrack: BgmTrackId;
  muted: boolean;
  bgmVolume: number;
  sfxVolume: number;
  playing: boolean;
  loadedTracks: BgmTrackId[];
  pendingTrack: BgmTrackId | null;
  fetchErrors: Partial<Record<BgmTrackId, string>>;
}

declare global {
  interface Window {
    __SKYCHAIN_AUDIO__?: {
      getState: () => AudioDebugState;
      unlock: () => void;
    };
  }
}

const TRACK_URLS: Record<BgmTrackId, string> = {
  bgm_sky_meadow: resolveAssetUrl('assets/audio/bgm_sky_meadow.mp3'),
  bgm_cloud_ascent: resolveAssetUrl('assets/audio/bgm_cloud_ascent.mp3'),
  bgm_celestial_summit: resolveAssetUrl('assets/audio/bgm_celestial_summit.mp3'),
};

const INITIAL_FADE_IN_SEC = 1.2;
const CROSSFADE_SEC = 2.5;
const VISIBILITY_FADE_OUT_SEC = 0.16;
const VISIBILITY_FADE_IN_SEC = 0.45;
const CURVE_STEPS = 16;

export function selectTrackForScene(
  inGame: boolean,
  altitude: number,
  endlessMode: boolean
): BgmTrackId {
  if (!inGame) return 'bgm_sky_meadow';
  if (endlessMode || altitude >= 550) return 'bgm_celestial_summit';
  if (altitude >= 220) return 'bgm_cloud_ascent';
  return 'bgm_sky_meadow';
}

interface ActiveVoice {
  trackId: BgmTrackId;
  source: AudioBufferSourceNode;
  gain: GainNode;
  fadingOut: boolean;
  stopTimer: number | null;
  rampStartTime: number;
  rampDuration: number;
  rampFrom: number;
  rampTo: number;
  rampMode: 'in' | 'out';
}

/**
 * Dynamic Gapless Web Audio BGM Engine.
 * - Lazy-fetches and decodes MP3 tracks into cached AudioBuffers on demand.
 * - Uses native AudioBufferSourceNode (`loop = true`) for sample-accurate gapless loops.
 * - Smooth 2.5s equal-power crossfades by scene & altitude, with lazy-load race protection.
 * - Autoplay-safe global gesture unlock (zero uncaught console errors) with 1.2s soft fade-in.
 * - Auto-pauses & suspends AudioContext on tab backgrounding (`visibilitychange` / `pagehide`)
 *   and cleanly resumes + fades back in when returning (`visibilitychange` / `pageshow`).
 */
class DynamicBgmEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private visibilityGain: GainNode | null = null;

  private bufferCache = new Map<BgmTrackId, AudioBuffer>();
  private inflightLoads = new Map<BgmTrackId, Promise<AudioBuffer | null>>();
  private voices = new Map<BgmTrackId, ActiveVoice>();
  private fetchErrors: Partial<Record<BgmTrackId, string>> = {};

  private initialized = false;
  private gestureListenersAttached = false;
  private unlocked = false;
  private hidden = false;

  private currentTrack: BgmTrackId | null = null;
  private targetTrack: BgmTrackId = 'bgm_sky_meadow';
  private pendingTrack: BgmTrackId | null = null;

  private muted = false;
  private bgmVolume = 0.65;
  private sfxVolume = 0.85;

  private suspendTimer: number | null = null;

  init(): void {
    if (typeof window === 'undefined') return;

    window.__SKYCHAIN_AUDIO__ = {
      getState: () => this.getState(),
      unlock: () => this.unlock(),
    };

    if (this.initialized) return;
    this.initialized = true;
    this.hidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;

    this.attachGestureListeners();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('pageshow', this.handlePageShow);
  }

  private attachGestureListeners(): void {
    if (this.gestureListenersAttached || typeof window === 'undefined') return;
    this.gestureListenersAttached = true;
    const opts: AddEventListenerOptions = { passive: true, capture: true };
    window.addEventListener('pointerdown', this.handleGesture, opts);
    window.addEventListener('keydown', this.handleGesture, opts);
    window.addEventListener('touchstart', this.handleGesture, opts);
  }

  private removeGestureListeners(): void {
    if (!this.gestureListenersAttached || typeof window === 'undefined') return;
    this.gestureListenersAttached = false;
    window.removeEventListener('pointerdown', this.handleGesture, true);
    window.removeEventListener('keydown', this.handleGesture, true);
    window.removeEventListener('touchstart', this.handleGesture, true);
  }

  private readonly handleGesture = (): void => {
    this.unlock();
  };

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.pauseForBackground(false);
    } else {
      this.resumeFromBackground();
    }
  };

  private readonly handlePageHide = (): void => {
    this.pauseForBackground(true);
  };

  private readonly handlePageShow = (): void => {
    if (typeof document === 'undefined' || !document.hidden) {
      this.resumeFromBackground();
    }
  };

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.initialized) this.init();

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : this.bgmVolume;

        const vis = ctx.createGain();
        vis.gain.value = this.hidden ? 0 : 1;

        master.connect(vis);
        vis.connect(ctx.destination);

        this.masterGain = master;
        this.visibilityGain = vis;

        ctx.onstatechange = () => {
          if (this.ctx && this.ctx.state === 'running' && !this.unlocked && !this.hidden) {
            this.onUnlocked();
          }
        };
      } catch {
        return;
      }
    }

    const ctx = this.ctx;
    if (!ctx) return;

    if (ctx.state === 'running') {
      if (!this.hidden) this.onUnlocked();
      return;
    }

    if (ctx.state === 'suspended' && !this.hidden) {
      try {
        const resumePromise = ctx.resume();
        if (resumePromise && typeof resumePromise.then === 'function') {
          resumePromise
            .then(() => {
              if (this.ctx && this.ctx.state === 'running' && !this.hidden) {
                this.onUnlocked();
              }
            })
            .catch(() => {
              // Swallow Autoplay / headless resume rejections — zero uncaught console errors
            });
        }
      } catch {
        // Ignore synchronous resume failures
      }
    }
  }

  private onUnlocked(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    this.removeGestureListeners();
    void this.ensureTrackPlaying(this.targetTrack, INITIAL_FADE_IN_SEC);
  }

  private pauseForBackground(immediate: boolean): void {
    this.hidden = true;
    this.clearSuspendTimer();
    soundEngine.setSuspended(true);

    if (!this.ctx || !this.visibilityGain) return;
    const now = this.ctx.currentTime;
    const param = this.visibilityGain.gain;

    if (immediate) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(0, now);
      if (this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
      return;
    }

    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(0, now + VISIBILITY_FADE_OUT_SEC);

    this.suspendTimer = window.setTimeout(() => {
      this.suspendTimer = null;
      if (this.hidden && this.ctx && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    }, Math.ceil((VISIBILITY_FADE_OUT_SEC + 0.03) * 1000));
  }

  private resumeFromBackground(): void {
    this.hidden = false;
    this.clearSuspendTimer();
    soundEngine.setSuspended(false);

    if (!this.ctx || !this.visibilityGain || !this.unlocked) return;

    const fadeVisIn = () => {
      if (this.hidden) {
        if (this.ctx && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
        return;
      }
      if (!this.ctx || !this.visibilityGain) return;
      const now = this.ctx.currentTime;
      const param = this.visibilityGain.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(1, now + VISIBILITY_FADE_IN_SEC);

      if (
        this.currentTrack !== this.targetTrack &&
        this.pendingTrack !== this.targetTrack &&
        !this.fetchErrors[this.targetTrack]
      ) {
        const dur = this.voices.size === 0 ? INITIAL_FADE_IN_SEC : CROSSFADE_SEC;
        void this.ensureTrackPlaying(this.targetTrack, dur);
      }
    };

    if (this.ctx.state === 'suspended') {
      try {
        const p = this.ctx.resume();
        if (p && typeof p.then === 'function') {
          p.then(fadeVisIn).catch(() => {});
        }
      } catch {
        // Ignore resume errors
      }
    } else if (this.ctx.state === 'running') {
      fadeVisIn();
    }
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      window.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyMasterGain(0.08);
  }

  setBgmVolume(vol: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(vol) ? vol : 0.65));
    this.bgmVolume = clamped;
    this.applyMasterGain(0.05);
  }

  setSfxVolume(vol: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(vol) ? vol : 0.85));
    this.sfxVolume = clamped;
  }

  private applyMasterGain(rampSec: number): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.bgmVolume;
    const now = this.ctx.currentTime;
    const param = this.masterGain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(target, now + rampSec);
  }

  syncScene(inGame: boolean, altitude: number, endlessMode: boolean): void {
    const nextTarget = selectTrackForScene(inGame, altitude, endlessMode);
    const changed = nextTarget !== this.targetTrack;
    this.targetTrack = nextTarget;

    if (!this.unlocked || !this.ctx) {
      return;
    }

    if (changed) {
      const duration = this.voices.size === 0 ? INITIAL_FADE_IN_SEC : CROSSFADE_SEC;
      void this.ensureTrackPlaying(nextTarget, duration);
      return;
    }

    if (
      this.currentTrack !== nextTarget &&
      this.pendingTrack !== nextTarget &&
      !this.fetchErrors[nextTarget]
    ) {
      const duration = this.voices.size === 0 ? INITIAL_FADE_IN_SEC : CROSSFADE_SEC;
      void this.ensureTrackPlaying(nextTarget, duration);
    }
  }

  private loadTrack(trackId: BgmTrackId): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(trackId);
    if (cached) return Promise.resolve(cached);

    const inflight = this.inflightLoads.get(trackId);
    if (inflight) return inflight;

    if (!this.ctx) return Promise.resolve(null);

    const url = TRACK_URLS[trackId];
    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} (${url})`);
        }
        const arrayBuf = await res.arrayBuffer();
        if (!this.ctx || this.ctx.state === 'closed') return null;
        const decoded = await this.ctx.decodeAudioData(arrayBuf.slice(0));
        this.bufferCache.set(trackId, decoded);
        delete this.fetchErrors[trackId];
        return decoded;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.fetchErrors[trackId] = msg;
        return null;
      } finally {
        this.inflightLoads.delete(trackId);
      }
    })();

    this.inflightLoads.set(trackId, promise);
    return promise;
  }

  private async ensureTrackPlaying(trackId: BgmTrackId, fadeDurationSec: number): Promise<void> {
    if (!this.ctx || !this.unlocked) return;

    const existing = this.voices.get(trackId);
    if (existing && !existing.fadingOut && this.currentTrack === trackId) {
      if (this.pendingTrack && this.pendingTrack !== trackId) {
        this.pendingTrack = null;
      }
      return;
    }

    if (existing && existing.fadingOut) {
      this.pendingTrack = null;
      this.crossfadeToExistingVoice(existing, fadeDurationSec);
      return;
    }

    const cached = this.bufferCache.get(trackId);
    if (cached) {
      this.pendingTrack = null;
      this.crossfadeToBuffer(trackId, cached, fadeDurationSec);
      return;
    }

    this.pendingTrack = trackId;
    const buffer = await this.loadTrack(trackId);

    if (this.pendingTrack === trackId) {
      this.pendingTrack = null;
    }

    // Handle lazy-load races cleanly: if targetTrack changed while loading, keep buffer cached and skip playback!
    if (!buffer || !this.ctx || !this.unlocked || this.targetTrack !== trackId) {
      return;
    }

    const postExisting = this.voices.get(trackId);
    if (postExisting && !postExisting.fadingOut && this.currentTrack === trackId) {
      return;
    }
    if (postExisting && postExisting.fadingOut) {
      this.crossfadeToExistingVoice(postExisting, fadeDurationSec);
      return;
    }

    this.crossfadeToBuffer(trackId, buffer, fadeDurationSec);
  }

  private crossfadeToExistingVoice(voice: ActiveVoice, fadeDurationSec: number): void {
    if (voice.stopTimer !== null) {
      window.clearTimeout(voice.stopTimer);
      voice.stopTimer = null;
    }
    voice.fadingOut = false;
    this.scheduleVoiceRamp(voice, 1, fadeDurationSec, 'in');
    this.fadeOutOtherVoices(voice.trackId, fadeDurationSec);
    this.currentTrack = voice.trackId;
  }

  private crossfadeToBuffer(trackId: BgmTrackId, buffer: AudioBuffer, fadeDurationSec: number): void {
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = buffer.duration;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, now);

    source.connect(gain);
    gain.connect(this.masterGain);
    source.start(now);

    const voice: ActiveVoice = {
      trackId,
      source,
      gain,
      fadingOut: false,
      stopTimer: null,
      rampStartTime: now,
      rampDuration: 0,
      rampFrom: 0,
      rampTo: 0,
      rampMode: 'in',
    };

    const stale = this.voices.get(trackId);
    if (stale) {
      this.stopAndDisposeVoice(trackId, stale);
    }

    this.voices.set(trackId, voice);
    this.scheduleVoiceRamp(voice, 1, fadeDurationSec, 'in');
    this.fadeOutOtherVoices(trackId, fadeDurationSec);
    this.currentTrack = trackId;
  }

  private readCurrentVoiceGain(voice: ActiveVoice, now: number): number {
    const elapsed = now - voice.rampStartTime;
    if (voice.rampDuration <= 0 || elapsed >= voice.rampDuration) {
      return voice.rampTo;
    }
    if (elapsed <= 0) {
      return voice.rampFrom;
    }
    const u = Math.min(1, Math.max(0, elapsed / voice.rampDuration));
    if (voice.rampMode === 'in') {
      const e = Math.sin(u * Math.PI * 0.5);
      return voice.rampFrom + (voice.rampTo - voice.rampFrom) * e;
    }
    const e = Math.cos(u * Math.PI * 0.5);
    return voice.rampTo + (voice.rampFrom - voice.rampTo) * e;
  }

  private scheduleVoiceRamp(
    voice: ActiveVoice,
    targetGain: number,
    durationSec: number,
    mode: 'in' | 'out'
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const startGain = this.readCurrentVoiceGain(voice, now);
    const param = voice.gain.gain;

    param.cancelScheduledValues(now);
    param.setValueAtTime(startGain, now);

    if (durationSec <= 0.01) {
      param.setValueAtTime(targetGain, now);
    } else {
      // 16-segment equal-power cosine/sine curve via linearRampToValueAtTime:
      // mathematically matches equal-power within 0.01 dB and never throws curve-overlap errors!
      for (let k = 1; k <= CURVE_STEPS; k++) {
        const u = k / CURVE_STEPS;
        const t = now + u * durationSec;
        const val =
          mode === 'in'
            ? startGain + (targetGain - startGain) * Math.sin(u * Math.PI * 0.5)
            : targetGain + (startGain - targetGain) * Math.cos(u * Math.PI * 0.5);
        param.linearRampToValueAtTime(val, t);
      }
    }

    voice.rampStartTime = now;
    voice.rampDuration = durationSec;
    voice.rampFrom = startGain;
    voice.rampTo = targetGain;
    voice.rampMode = mode;
  }

  private fadeOutOtherVoices(keepTrackId: BgmTrackId, durationSec: number): void {
    for (const [id, voice] of this.voices.entries()) {
      if (id === keepTrackId) continue;
      voice.fadingOut = true;
      if (voice.stopTimer !== null) {
        window.clearTimeout(voice.stopTimer);
        voice.stopTimer = null;
      }
      this.scheduleVoiceRamp(voice, 0, durationSec, 'out');
      const cleanupMs = Math.ceil((durationSec + 0.12) * 1000);
      voice.stopTimer = window.setTimeout(() => {
        this.stopAndDisposeVoice(id, voice);
      }, cleanupMs);
    }
  }

  private stopAndDisposeVoice(trackId: BgmTrackId, voice: ActiveVoice): void {
    if (voice.stopTimer !== null) {
      window.clearTimeout(voice.stopTimer);
      voice.stopTimer = null;
    }
    try {
      voice.source.stop();
    } catch {
      // Already stopped
    }
    try {
      voice.source.disconnect();
      voice.gain.disconnect();
    } catch {
      // Already disconnected
    }
    if (this.voices.get(trackId) === voice) {
      this.voices.delete(trackId);
    }
  }

  getState(): AudioDebugState {
    const contextState: AudioContextState | 'uninitialized' = this.ctx ? this.ctx.state : 'uninitialized';
    const hasActiveVoice = this.currentTrack !== null && this.voices.has(this.currentTrack);
    return {
      unlocked: this.unlocked,
      contextState,
      currentTrack: this.currentTrack,
      targetTrack: this.targetTrack,
      muted: this.muted,
      bgmVolume: this.bgmVolume,
      sfxVolume: this.sfxVolume,
      playing: this.unlocked && !this.hidden && contextState === 'running' && hasActiveVoice,
      loadedTracks: Array.from(this.bufferCache.keys()),
      pendingTrack: this.pendingTrack,
      fetchErrors: { ...this.fetchErrors },
    };
  }
}

export const bgmEngine = new DynamicBgmEngine();
