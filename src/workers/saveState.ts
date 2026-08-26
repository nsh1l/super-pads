(() => {
const fs = require('node:fs') as typeof import('node:fs');
const path = require('node:path') as typeof import('node:path');
const { errorMessage } = require('../errors') as typeof import('../errors');

type SaveStateTask = import('../types').SaveStateTask;

globalThis.onmessage = (event: MessageEvent<SaveStateTask>): void => {
  const { root, state } = event.data;
  if (!state) {
    globalThis.postMessage({ success: false, error: 'No state.' });
    return;
  }
  if (!root) {
    globalThis.postMessage({ success: false, error: 'No root.' });
    return;
  }

  try {
    fs.writeFileSync(path.join(root, 'super-pads.json'), JSON.stringify(state, null, 2), { flag: 'w' });
    globalThis.postMessage({ success: true });
  } catch (error) {
    globalThis.postMessage({ success: false, error: errorMessage(error) });
  }
};
})();
