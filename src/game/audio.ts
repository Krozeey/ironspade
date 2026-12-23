class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  muted = false;

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      // Pre-generate 1.2s white noise buffer for gunfire, digging, explosions
      const sampleRate = this.ctx.sampleRate;
      const len = Math.floor(sampleRate * 1.2);
      this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private getReady(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private playNoiseBurst(
    duration: number,
    volume: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    delay = 0
  ): void {
    const ctx = this.getReady();
    if (!ctx || !this.noiseBuffer) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freqStart, t);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + duration);
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t);
    src.stop(t + duration);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    volume: number,
    type: OscillatorType = 'triangle',
    delay = 0
  ): void {
    const ctx = this.getReady();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + duration);
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration);
  }

  playShot(weapon: 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper', distance = 0): void {
    const atten = Math.max(0.06, Math.min(1, 1 - distance / 130));
    if (weapon === 'pistol') {
      this.playNoiseBurst(0.08, 0.22 * atten, 'bandpass', 2400, 720);
      this.playTone(340, 120, 0.065, 0.16 * atten, 'triangle');
    } else if (weapon === 'rifle') {
      this.playNoiseBurst(0.18, 0.34 * atten, 'bandpass', 1800, 320);
      this.playTone(210, 52, 0.14, 0.28 * atten, 'sawtooth');
      this.playNoiseBurst(0.08, 0.18 * atten, 'highpass', 2400, 1200, 0.01);
    } else if (weapon === 'sniper') {
      this.playNoiseBurst(0.36, 0.48 * atten, 'lowpass', 2600, 180);
      this.playTone(170, 36, 0.26, 0.38 * atten, 'sawtooth');
      this.playNoiseBurst(0.14, 0.28 * atten, 'highpass', 2800, 900, 0.015);
      // Bolt action cycle for shooter
      if (distance < 6) {
        this.playNoiseBurst(0.045, 0.11, 'bandpass', 2100, 1100, 0.42);
        this.playNoiseBurst(0.055, 0.12, 'bandpass', 1200, 2300, 0.58);
      }
    } else if (weapon === 'smg') {
      this.playNoiseBurst(0.09, 0.2 * atten, 'bandpass', 2200, 520);
      this.playTone(260, 88, 0.07, 0.16 * atten, 'square');
    } else {
      this.playNoiseBurst(0.28, 0.42 * atten, 'lowpass', 1600, 220);
      this.playTone(135, 38, 0.22, 0.35 * atten, 'sawtooth');
      // Pump rack click
      if (distance < 6) {
        this.playNoiseBurst(0.045, 0.1, 'bandpass', 1800, 900, 0.34);
        this.playNoiseBurst(0.045, 0.1, 'bandpass', 1300, 2100, 0.46);
      }
    }
  }

  playBuy(): void {
    this.playTone(660, 880, 0.08, 0.11, 'triangle', 0);
    this.playTone(990, 1320, 0.13, 0.12, 'sine', 0.07);
  }

  playClipPing(): void {
    this.playTone(2680, 2560, 0.28, 0.11, 'sine');
    this.playTone(3920, 3820, 0.16, 0.05, 'sine', 0.01);
  }

  playReload(): void {
    this.playNoiseBurst(0.06, 0.12, 'bandpass', 1400, 700, 0.05);
    this.playTone(540, 360, 0.05, 0.06, 'square', 0.25);
    this.playNoiseBurst(0.07, 0.14, 'bandpass', 950, 1800, 0.65);
  }

  playDig(): void {
    this.playNoiseBurst(0.11, 0.24, 'lowpass', 900, 260);
    this.playTone(130, 62, 0.09, 0.16, 'triangle');
  }

  playBuild(): void {
    this.playTone(310, 480, 0.055, 0.14, 'triangle');
    this.playNoiseBurst(0.045, 0.11, 'bandpass', 1200, 600);
  }

  playHit(headshot: boolean, killed: boolean): void {
    if (headshot) {
      this.playTone(1480, 980, 0.09, 0.2, 'triangle');
      this.playTone(2200, 1600, 0.07, 0.12, 'sine', 0.02);
    } else {
      this.playTone(880, 520, 0.05, 0.13, 'square');
    }
    if (killed) {
      this.playTone(620, 940, 0.12, 0.12, 'triangle', 0.05);
    }
  }

  playDamage(): void {
    this.playTone(190, 72, 0.14, 0.2, 'sawtooth');
    this.playNoiseBurst(0.1, 0.18, 'lowpass', 700, 200);
  }

  playFootstep(inWater: boolean): void {
    if (inWater) {
      this.playNoiseBurst(0.1, 0.08, 'bandpass', 1100, 480);
    } else {
      this.playNoiseBurst(0.045, 0.06, 'lowpass', 620, 220);
    }
  }

  playGrenadePin(): void {
    this.playTone(1850, 1250, 0.05, 0.1, 'sine');
    this.playNoiseBurst(0.04, 0.08, 'highpass', 2600, 1600, 0.02);
  }

  playGrenadeTick(): void {
    this.playTone(980, 860, 0.04, 0.06, 'square');
  }

  playExplosion(distance = 0): void {
    const atten = Math.max(0.08, Math.min(1, 1 - distance / 130));
    this.playNoiseBurst(0.65, 0.55 * atten, 'lowpass', 950, 90);
    this.playTone(95, 28, 0.52, 0.42 * atten, 'sawtooth');
    this.playNoiseBurst(0.28, 0.28 * atten, 'bandpass', 1800, 380, 0.04);
  }

  playCollapse(): void {
    this.playNoiseBurst(0.24, 0.16, 'lowpass', 680, 160);
    this.playTone(110, 58, 0.2, 0.1, 'triangle', 0.05);
  }

  playResupply(): void {
    this.playTone(580, 880, 0.1, 0.09, 'sine');
    this.playTone(880, 1170, 0.14, 0.09, 'sine', 0.08);
  }

  playObjective(kind: 'taken' | 'captured' | 'returned' | 'dropped'): void {
    if (kind === 'captured') {
      this.playTone(523, 523, 0.14, 0.14, 'triangle', 0);
      this.playTone(659, 659, 0.14, 0.14, 'triangle', 0.11);
      this.playTone(784, 784, 0.28, 0.16, 'triangle', 0.22);
    } else if (kind === 'taken') {
      this.playTone(440, 620, 0.16, 0.14, 'sawtooth', 0);
      this.playTone(620, 740, 0.16, 0.12, 'sawtooth', 0.12);
    } else if (kind === 'returned') {
      this.playTone(523, 659, 0.16, 0.1, 'sine', 0);
    } else {
      this.playTone(420, 260, 0.18, 0.11, 'triangle', 0);
    }
  }

  playStreakUnlock(): void {
    this.playTone(587, 587, 0.08, 0.12, 'triangle', 0);
    this.playTone(880, 1175, 0.16, 0.14, 'triangle', 0.07);
  }

  playMultiKill(count: number): void {
    const base = Math.min(880, 440 + count * 55);
    this.playTone(base, base * 1.12, 0.14, 0.15, 'sawtooth', 0);
    this.playTone(base * 1.25, base * 1.5, 0.24, 0.18, 'triangle', 0.06);
    this.playNoiseBurst(0.18, 0.14, 'highpass', 1800, 600, 0.02);
  }

  playJetFlyby(): void {
    this.playNoiseBurst(1.15, 0.28, 'bandpass', 1400, 260, 0);
    this.playTone(220, 92, 0.9, 0.16, 'sawtooth', 0.05);
  }

  playAircraftBoom(distance = 0): void {
    const atten = Math.max(0.15, Math.min(1, 1 - distance / 180));
    this.playNoiseBurst(0.95, 0.6 * atten, 'lowpass', 1100, 75);
    this.playTone(110, 24, 0.72, 0.45 * atten, 'sawtooth');
    this.playNoiseBurst(0.4, 0.3 * atten, 'bandpass', 1900, 320, 0.08);
  }

  playRadioCall(kind: 'heli' | 'nuke' | 'uav' = 'heli'): void {
    // Tactical walkie-talkie PTT click + static squelch + confirmation roger beep
    this.playNoiseBurst(0.05, 0.16, 'bandpass', 2400, 1400, 0);
    this.playTone(1120, 1120, 0.055, 0.12, 'square', 0.05);
    this.playTone(kind === 'nuke' ? 740 : 1480, kind === 'nuke' ? 980 : 1760, 0.08, 0.13, 'triangle', 0.12);
    this.playNoiseBurst(0.14, 0.1, 'bandpass', 1900, 900, 0.22);
    this.playTone(1320, 980, 0.06, 0.11, 'sine', 0.56);
    this.playNoiseBurst(0.04, 0.12, 'highpass', 2200, 1500, 0.64);
  }

  playNukeSirenTick(urgent = false): void {
    this.playTone(urgent ? 940 : 760, urgent ? 620 : 520, 0.34, urgent ? 0.22 : 0.16, 'sawtooth', 0);
    this.playTone(urgent ? 1240 : 1020, urgent ? 820 : 680, 0.28, urgent ? 0.1 : 0.07, 'triangle', 0.06);
  }

  playNukeDetonation(): void {
    this.playNoiseBurst(1.15, 0.72, 'lowpass', 1400, 55, 0);
    this.playTone(92, 22, 1.1, 0.58, 'sawtooth', 0);
    this.playTone(62, 18, 1.15, 0.52, 'sine', 0.04);
    this.playNoiseBurst(0.85, 0.44, 'bandpass', 1800, 220, 0.15);
  }
}

export const soundEngine = new SoundEngine();
