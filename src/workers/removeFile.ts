(() => {
const fs = require('node:fs') as typeof import('node:fs');
const { errorMessage } = require('../errors') as typeof import('../errors');

type RemoveFileTask = import('../types').RemoveFileTask;

globalThis.onmessage = (event: MessageEvent<RemoveFileTask>): void => {
  const { file, pad } = event.data;
  if (!file) {
    globalThis.postMessage({ success: false, error: 'No file.' });
    return;
  }

  try {
    fs.unlinkSync(file);
    globalThis.postMessage({ success: true, pad });
  } catch (error) {
    globalThis.postMessage({ success: false, pad, error: errorMessage(error) });
  }
};
})();
