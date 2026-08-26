(() => {
const path = require('node:path') as typeof import('node:path');
const fs = require('node:fs') as typeof import('node:fs');
const { AudioPadInfo } = require('@uttori/audio-padinfo') as typeof import('@uttori/audio-padinfo');
const { errorMessage } = require('../errors') as typeof import('../errors');

type EncodePadsTask = import('../types').EncodePadsTask;

globalThis.onmessage = (event: MessageEvent<EncodePadsTask>): void => {
  const { file, directory, pads } = event.data;

  if (!file) {
    globalThis.postMessage({ success: false, error: 'No file.' });
    return;
  }
  if (!directory) {
    globalThis.postMessage({ success: false, error: 'No directory.' });
    return;
  }
  if (!Array.isArray(pads) || pads.length === 0) {
    globalThis.postMessage({ success: false, error: 'No pads.' });
    return;
  }

  try {
    const output = Buffer.concat(pads.map((pad) => AudioPadInfo.encodePad(pad)));
    fs.writeFileSync(path.resolve(directory, file), output, { flag: 'w' });
    globalThis.postMessage({ success: true });
  } catch (error) {
    globalThis.postMessage({ success: false, error: errorMessage(error) });
  }
};
})();
