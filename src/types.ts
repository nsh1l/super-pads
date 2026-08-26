export type PadChannels = 'Mono' | 'Stereo' | 'Convert' | 1 | 2;

export interface PadInfo {
  label: string;
  filename: string;
  available: boolean;
  originalSampleStart: number;
  originalSampleEnd: number;
  userSampleStart: number;
  userSampleEnd: number;
  volume: number;
  lofi: boolean;
  loop: boolean;
  gate: boolean;
  reverse: boolean;
  format: string;
  channels: PadChannels;
  tempoMode: string;
  originalTempo: number;
  userTempo: number;
  convert?: boolean;
  remove?: boolean;
  externalFile?: string;
  externalFileSize?: number;
  duration?: number;
  size?: number;
}

export type PadInput = Partial<Omit<PadInfo, 'channels'>> & {
  channels?: PadChannels;
};

export interface AppState {
  root: string;
  pads: Record<string, PadInfo>;
  padInfo: string;
  currentPad: string;
  currentBank: string;
}

export interface PickSDCardResult {
  root: string;
  valid: boolean;
  error?: string;
}

export interface PickFileResult {
  file?: string;
  error?: string;
}

export interface EncodeFileTask {
  file: string;
  directory: string;
  pad: Pick<PadInfo, 'label' | 'filename' | 'channels'>;
}

export interface EncodePadsTask {
  file: string;
  directory: string;
  pads: PadInput[];
}

export interface ParsePadsTask {
  root: string;
}

export interface RemoveFileTask {
  file: string;
  pad: PadInfo;
}

export interface SaveStateTask {
  root: string;
  state: AppState;
}

export interface LoadStateTask {
  root: string;
}

export type WorkerSuccess<T extends object = Record<never, never>> = { success: true } & T;
export type WorkerFailure = { success: false; error: string; pad?: PadInfo };
export type WorkerResult<T extends object = Record<never, never>> = WorkerSuccess<T> | WorkerFailure;

export interface LegacyPad extends Omit<PadInfo, 'available'> {
  available?: boolean;
  avaliable?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

/**
 * Converts the upstream audio-padinfo typo at the integration boundary.
 * App state deliberately exposes only the correctly spelled `available` field.
 */
export const normalizePad = (value: LegacyPad): PadInfo => {
  const { avaliable, available, ...pad } = value;
  return {
    ...pad,
    available: available ?? avaliable ?? false,
  };
};

export const normalizeState = (value: unknown): AppState => {
  if (!isRecord(value) || !isRecord(value.pads)) {
    throw new Error('Invalid saved state.');
  }

  const pads = Object.fromEntries(Object.entries(value.pads).map(([label, pad]) => {
    if (!isRecord(pad)) {
      throw new Error(`Invalid saved pad: ${label}`);
    }
    return [label, normalizePad({ ...pad, label } as LegacyPad)];
  }));

  return {
    root: typeof value.root === 'string' ? value.root : '',
    pads,
    padInfo: typeof value.padInfo === 'string' ? value.padInfo : 'PAD_INFO.BIN',
    currentPad: typeof value.currentPad === 'string' ? value.currentPad : 'A1',
    currentBank: typeof value.currentBank === 'string' ? value.currentBank : 'bank-a',
  };
};
