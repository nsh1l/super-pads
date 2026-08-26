(() => {
const fs = require('node:fs') as typeof import('node:fs');
const path = require('node:path') as typeof import('node:path');
const { errorMessage } = require('../errors') as typeof import('../errors');
const { normalizeState } = require('../types') as typeof import('../types');

type LoadStateTask = import('../types').LoadStateTask;

globalThis.onmessage = (event: MessageEvent<LoadStateTask>): void => {
  const { root } = event.data;
  if (!root) {
    globalThis.postMessage({ success: false, error: 'No root.' });
    return;
  }

  try {
    const state = normalizeState(JSON.parse(fs.readFileSync(path.join(root, 'super-pads.json'), 'utf8')));
    globalThis.postMessage({ success: true, state });
  } catch (error) {
    globalThis.postMessage({ success: false, error: errorMessage(error) });
  }
};
})();
