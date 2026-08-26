(() => {
const path = require('node:path') as typeof import('node:path');
const fs = require('node:fs') as typeof import('node:fs');
const { execFile } = require('node:child_process') as typeof import('node:child_process');
const { AudioWAV } = require('@uttori/audio-wave') as typeof import('@uttori/audio-wave');
const { path: bundledFFmpegPath } = require('ffmpeg-static-electron') as typeof import('ffmpeg-static-electron');
const { errorMessage } = require('../errors') as typeof import('../errors');

type EncodeFileTask = import('../types').EncodeFileTask;

const ffmpegPath = bundledFFmpegPath.replace('app.asar', 'app.asar.unpacked');

const runFFmpeg = ({
  file,
  output,
  channels,
}: {
  file: string;
  output: string;
  channels: EncodeFileTask['pad']['channels'];
}): Promise<void> => new Promise((resolve, reject) => {
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-vn',
    '-ac',
    channels === 'Stereo' ? '2' : '1',
    '-ar',
    '44100',
    '-acodec',
    'pcm_s16le',
    '-y',
    output,
  ];

  execFile(ffmpegPath, args, { windowsHide: true }, (error, _stdout, stderr) => {
    if (error) {
      const detail = (stderr || '').trim();
      reject(new Error(detail ? `FFmpeg failed: ${detail}` : error.message));
      return;
    }
    resolve();
  });
});

const replaceOutput = (source: string, destination: string, temporaryDirectory: string): void => {
  try {
    // POSIX replaces the destination atomically, preserving the old file if it fails.
    fs.renameSync(source, destination);
    return;
  } catch (firstError) {
    // Windows does not replace an existing destination with renameSync().
    if (!fs.existsSync(destination)) {
      throw firstError;
    }

    const backup = path.join(temporaryDirectory, 'original.wav');
    fs.renameSync(destination, backup);
    try {
      fs.renameSync(source, destination);
    } catch (replacementError) {
      try {
        fs.renameSync(backup, destination);
      } catch (restoreError) {
        const error = replacementError as Error & { preserveTemporaryDirectory?: boolean };
        error.message = `${error.message}; original file was left at ${backup}: ${errorMessage(restoreError)}`;
        error.preserveTemporaryDirectory = true;
        throw error;
      }
      throw replacementError;
    }
  }
};

globalThis.onmessage = async (event: MessageEvent<EncodeFileTask>): Promise<void> => {
  const { file, directory, pad } = event.data;

  if (!file) {
    globalThis.postMessage({ success: false, error: 'No file.' });
    return;
  }
  if (!directory) {
    globalThis.postMessage({ success: false, error: 'No directory.' });
    return;
  }
  if (!pad) {
    globalThis.postMessage({ success: false, error: 'No pad.' });
    return;
  }

  const outputPath = path.resolve(directory, pad.filename);
  let temporaryDirectory: string | undefined;
  let preserveTemporaryDirectory = false;

  try {
    // Keep FFmpeg and WAV reconstruction off the destination. This protects an
    // existing pad when either step fails and keeps replacement same-filesystem.
    temporaryDirectory = fs.mkdtempSync(path.join(path.dirname(outputPath), '.super-pads-'));
    const ffmpegOutput = path.join(temporaryDirectory, pad.filename);

    await runFFmpeg({ file, output: ffmpegOutput, channels: pad.channels });

    const chunks = AudioWAV.fromFile(fs.readFileSync(ffmpegOutput)).chunks;
    const oldFormat = chunks.find((chunk) => chunk.type === 'format');
    const dataChunk = chunks.find((chunk) => chunk.type === 'data');
    if (!oldFormat || !dataChunk) {
      throw new Error('FFmpeg output does not contain required WAV chunks.');
    }

    // FFMPEG omits the last 2 bytes of the format chunk but the OEM tool has them.
    const formatChunk = AudioWAV.encodeFMT(oldFormat.value);
    const rolandChunk = AudioWAV.encodeRLND({ device: 'roifspsx', sampleIndex: pad.label });
    const outputChunks = [formatChunk, rolandChunk, Buffer.from(dataChunk.chunk)];
    const size = 4 + outputChunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = Buffer.concat([AudioWAV.encodeHeader({ size }), ...outputChunks]);

    fs.writeFileSync(ffmpegOutput, output);
    replaceOutput(ffmpegOutput, outputPath, temporaryDirectory);

    globalThis.postMessage({ success: true, pad, size: output.length });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'preserveTemporaryDirectory' in error) {
      preserveTemporaryDirectory = Boolean(error.preserveTemporaryDirectory);
    }
    console.error(error);
    globalThis.postMessage({ success: false, pad, error: errorMessage(error) });
  } finally {
    if (temporaryDirectory && !preserveTemporaryDirectory) {
      try {
        fs.rmSync(temporaryDirectory, { recursive: true, force: true });
      } catch (cleanupError) {
        console.error(cleanupError);
      }
    }
  }
};
})();
