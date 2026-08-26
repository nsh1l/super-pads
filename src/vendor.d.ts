declare module '@uttori/audio-padinfo' {
  export interface AudioPad {
    label: string;
    filename: string;
    avaliable?: boolean;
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
    channels: string | number;
    tempoMode: string;
    originalTempo: number;
    userTempo: number;
  }

  export class AudioPadInfo {
    static fromFile(data: Buffer): { pads: AudioPad[] };
    static encodePad(data?: object): Buffer;
    static getPadLabel(index: number): string;
  }
}

declare module '@uttori/audio-wave' {
  export interface AudioWaveChunk {
    type: string;
    chunk: Uint8Array;
    value: {
      channels?: number;
      sampleRate?: number;
      bitsPerSample?: number;
      duration?: number;
      device?: string;
      sampleIndex?: number;
      sampleLabel?: string;
    };
  }

  export const AudioWAV: {
    fromFile(data: Buffer): { chunks: AudioWaveChunk[] };
    encodeFMT(data: AudioWaveChunk['value']): Buffer;
    encodeRLND(data: { device: string; sampleIndex: number | string }): Buffer;
    encodeHeader(data: { size: number }): Buffer;
  };
}

declare module 'ffmpeg-static-electron' {
  export const path: string;
}
