(() => {
const path = require('node:path') as typeof import('node:path');
const fs = require('node:fs') as typeof import('node:fs');
const { AudioPadInfo } = require('@uttori/audio-padinfo') as typeof import('@uttori/audio-padinfo');
const { AudioWAV } = require('@uttori/audio-wave') as typeof import('@uttori/audio-wave');
const { errorMessage } = require('../errors') as typeof import('../errors');
const { normalizePad } = require('../types') as typeof import('../types');

type LegacyPad = import('../types').LegacyPad;
type ParsePadsTask = import('../types').ParsePadsTask;

const getLabel = (file: string): string => file.replaceAll('.WAV', '').replaceAll('0', '');

globalThis.onmessage = (event: MessageEvent<ParsePadsTask>): void => {
  const { root } = event.data;
  if (!root) {
    globalThis.postMessage({ success: false, error: 'No root.' });
    return;
  }

  let pads: ReturnType<typeof normalizePad>[];
  const directory = path.join(root, 'ROLAND', 'SP-404SX', 'SMPL');
  try {
    const data = fs.readFileSync(path.join(directory, 'PAD_INFO.BIN'));
    const parsed = AudioPadInfo.fromFile(data).pads as LegacyPad[];
    pads = parsed.map(normalizePad);
  } catch (error) {
    globalThis.postMessage({ success: false, error: errorMessage(error) });
    return;
  }

  // Add file meta-data for each pad with a file. This is bonus data only.
  try {
    for (const file of fs.readdirSync(directory)) {
      if (file.startsWith('.') || path.extname(file) !== '.WAV') {
        continue;
      }

      try {
        const pad = pads.find((candidate) => candidate.label === getLabel(file));
        if (!pad) {
          continue;
        }
        const filePath = path.join(directory, file);
        const data = fs.readFileSync(filePath);
        const dataChunk = AudioWAV.fromFile(data).chunks.find((chunk) => chunk.type === 'data');
        if (!dataChunk || typeof dataChunk.value.duration !== 'number') {
          continue;
        }
        pad.duration = dataChunk.value.duration;
        pad.size = fs.statSync(filePath).size;
      } catch (error) {
        console.error(error);
      }
    }
  } catch (error) {
    // PAD_INFO.BIN was valid; metadata enrichment should not prevent loading it.
    console.error(error);
  }

  globalThis.postMessage({ success: true, pads });
};
})();
