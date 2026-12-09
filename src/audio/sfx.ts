export type SfxEvent =
  | "click"
  | "select"
  | "order"
  | "gather"
  | "build"
  | "train"
  | "woof"
  | "meow"
  | "heal"
  | "victory"
  | "defeat";

export interface SfxPlayer {
  readonly muted: boolean;
  prime(): void;
  setMuted(muted: boolean): void;
  toggleMuted(): boolean;
  play(event: SfxEvent): void;
}

interface ToneSpec {
  frequency: number;
  endFrequency?: number;
  start: number;
  duration: number;
  type: OscillatorType;
  volume: number;
}

/** Маленький синтезатор Web Audio: мягкие звуки без внешних аудиофайлов. */
export function createSfxPlayer(): SfxPlayer {
  let audioContext: AudioContext | null = null;
  let muted = false;

  function context(): AudioContext | null {
    if (muted) {
      return null;
    }
    if (!audioContext) {
      audioContext = new AudioContext();
    }
    if (audioContext.state === "suspended") {
      void audioContext.resume();
    }
    return audioContext;
  }

  function tone(spec: ToneSpec): void {
    const ctx = context();
    if (!ctx) {
      return;
    }
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime + spec.start;
    const end = start + spec.duration;
    oscillator.type = spec.type;
    oscillator.frequency.setValueAtTime(spec.frequency, start);
    if (spec.endFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(spec.endFrequency, end);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(spec.volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.02);
  }

  function play(event: SfxEvent): void {
    if (muted) {
      return;
    }
    switch (event) {
      case "click":
        tone({ frequency: 520, start: 0, duration: 0.055, type: "sine", volume: 0.035 });
        break;
      case "select":
        tone({ frequency: 620, start: 0, duration: 0.06, type: "triangle", volume: 0.04 });
        break;
      case "order":
        tone({ frequency: 430, endFrequency: 560, start: 0, duration: 0.09, type: "triangle", volume: 0.04 });
        break;
      case "gather":
        tone({ frequency: 190, endFrequency: 95, start: 0, duration: 0.055, type: "square", volume: 0.025 });
        tone({ frequency: 240, endFrequency: 120, start: 0.065, duration: 0.05, type: "square", volume: 0.02 });
        break;
      case "build":
        tone({ frequency: 330, start: 0, duration: 0.045, type: "triangle", volume: 0.04 });
        tone({ frequency: 260, start: 0.07, duration: 0.045, type: "triangle", volume: 0.032 });
        break;
      case "train":
        tone({ frequency: 520, endFrequency: 760, start: 0, duration: 0.1, type: "sine", volume: 0.04 });
        break;
      case "woof":
        tone({ frequency: 210, endFrequency: 130, start: 0, duration: 0.09, type: "sawtooth", volume: 0.03 });
        tone({ frequency: 190, endFrequency: 120, start: 0.12, duration: 0.08, type: "sawtooth", volume: 0.024 });
        break;
      case "meow":
        tone({ frequency: 520, endFrequency: 720, start: 0, duration: 0.13, type: "sine", volume: 0.032 });
        tone({ frequency: 720, endFrequency: 430, start: 0.13, duration: 0.14, type: "sine", volume: 0.026 });
        break;
      case "heal":
        tone({ frequency: 660, start: 0, duration: 0.12, type: "sine", volume: 0.03 });
        tone({ frequency: 880, start: 0.1, duration: 0.16, type: "sine", volume: 0.026 });
        break;
      case "victory":
        tone({ frequency: 523, start: 0, duration: 0.14, type: "triangle", volume: 0.045 });
        tone({ frequency: 659, start: 0.13, duration: 0.14, type: "triangle", volume: 0.045 });
        tone({ frequency: 784, start: 0.26, duration: 0.24, type: "triangle", volume: 0.05 });
        tone({ frequency: 1046, start: 0.42, duration: 0.3, type: "sine", volume: 0.04 });
        break;
      case "defeat":
        tone({ frequency: 330, endFrequency: 260, start: 0, duration: 0.22, type: "triangle", volume: 0.035 });
        tone({ frequency: 250, endFrequency: 210, start: 0.22, duration: 0.24, type: "triangle", volume: 0.026 });
        break;
    }
  }

  return {
    get muted() {
      return muted;
    },
    prime() {
      if (!muted) {
        context();
      }
    },
    setMuted(nextMuted: boolean) {
      muted = nextMuted;
    },
    toggleMuted() {
      muted = !muted;
      return muted;
    },
    play,
  };
}
