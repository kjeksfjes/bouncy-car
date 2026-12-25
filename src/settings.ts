/** How much the camera shakes on hits and landings (see OrbitCamera.shakeScale). */
export type Shake = 'full' | 'reduced' | 'off';
export type SpeedUnit = 'kmh' | 'mph';
/** The player's engine sound: `legacy` is the simpler one, as the AI cars have (see EngineVoice). */
export type EngineSound = 'standard' | 'legacy';

/** The player's settings (the pause card's Settings tab), kept in the browser under SETTINGS_STORE. */
export interface Settings {
  /** See Car.tractionControl. */
  tractionControl: boolean;
  /** See Car.abs. */
  abs: boolean;
  shake: Shake;
  /** Snow and dirt sticking to the camera's lens (see LensDirt). */
  lensDirt: boolean;
  /** A big crash cuts to the crash cam, in slow motion (see Game.crashed). */
  crashCam: boolean;
  speedUnit: SpeedUnit;
  engine: EngineSound;
  /** The game's loudness, 0..1 in tenths (see GameAudio.setVolume). */
  volume: number;
}

export const DEFAULT_SETTINGS: Settings = { tractionControl: false, abs: true, shake: 'full', lensDirt: true, crashCam: true, speedUnit: 'kmh', engine: 'standard', volume: 1 };

/** How much of the full shake each setting keeps (see OrbitCamera.shakeScale). Feel values. */
export const SHAKE_SCALE: Record<Shake, number> = { full: 1, reduced: 0.4, off: 0 };

const SETTINGS_STORE = 'bouncy-car:settings';

/**
 * The settings as kept last time: each one kept as one of its values, else its default (a build
 * may have added a setting since, or dropped a value).
 */
export function loadSettings(): Settings {
  const kept = localStorage.getItem(SETTINGS_STORE);
  if (!kept) return { ...DEFAULT_SETTINGS };
  const parsed = JSON.parse(kept) as Partial<Record<keyof Settings, unknown>>;
  const D = DEFAULT_SETTINGS;
  const oneOf = <T>(value: unknown, values: readonly T[], fallback: T): T => (values.includes(value as T) ? (value as T) : fallback);
  return {
    tractionControl: oneOf(parsed.tractionControl, [true, false], D.tractionControl),
    abs: oneOf(parsed.abs, [true, false], D.abs),
    shake: oneOf(parsed.shake, ['full', 'reduced', 'off'] as const, D.shake),
    lensDirt: oneOf(parsed.lensDirt, [true, false], D.lensDirt),
    crashCam: oneOf(parsed.crashCam, [true, false], D.crashCam),
    speedUnit: oneOf(parsed.speedUnit, ['kmh', 'mph'] as const, D.speedUnit),
    engine: oneOf(parsed.engine, ['standard', 'legacy'] as const, D.engine),
    volume: typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1 ? Math.round(parsed.volume * 10) / 10 : D.volume,
  };
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(SETTINGS_STORE, JSON.stringify(settings));
}
