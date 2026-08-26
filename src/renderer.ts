/* eslint-disable no-use-before-define */
const { ipcRenderer } = require('electron') as typeof import('electron');
const WaveformData = require('waveform-data') as typeof import('waveform-data').default;
const formatBytes = (require('./build/src/formatBytes') as typeof import('./formatBytes')).default;
const { errorMessage } = require('./build/src/errors') as typeof import('./errors');

type AppState = import('./types').AppState;
type EncodeFileTask = import('./types').EncodeFileTask;
type EncodePadsTask = import('./types').EncodePadsTask;
type LoadStateTask = import('./types').LoadStateTask;
type PadInfo = import('./types').PadInfo;
type ParsePadsTask = import('./types').ParsePadsTask;
type PickFileResult = import('./types').PickFileResult;
type PickSDCardResult = import('./types').PickSDCardResult;
type RemoveFileTask = import('./types').RemoveFileTask;
type SaveStateTask = import('./types').SaveStateTask;
type WorkerResult<T extends object = Record<never, never>> = import('./types').WorkerResult<T>;

interface Noise {
  seed(seed: number): void;
  simplex3(x: number, y: number, z: number): number;
}

const noise = (window as unknown as Window & { noise: Noise }).noise;

const element = <T extends Element>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return found;
};

let state: AppState = {
  root: '',
  pads: {},
  padInfo: 'PAD_INFO.BIN',
  currentPad: 'A1',
  currentBank: 'bank-a',
};

const currentPad = (): PadInfo => {
  const pad = state.pads[state.currentPad];
  if (!pad) {
    throw new Error(`Unknown pad: ${state.currentPad}`);
  }
  return pad;
};

let requestId: number | undefined;
const loading = element<HTMLDivElement>('.loading');
noise.seed(Math.random());
loading.addEventListener('click', () => {
  noise.seed(Math.random());
});

const speed = 0.0005;
const showLoading = (): void => {
  for (const canvas of document.querySelectorAll('.loading canvas')) {
    canvas.remove();
  }
  loading.style.display = 'block';

  const resolution = Math.ceil(window.innerHeight / 32);
  let width = Math.ceil(window.innerWidth / resolution);
  let height = Math.ceil(window.innerHeight / resolution);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  loading.append(canvas);

  const setSize = (): void => {
    width = Math.ceil(window.innerWidth / resolution);
    height = Math.ceil(window.innerHeight / resolution);
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };

  let progress = 0;
  const draw = (): void => {
    if (!context) {
      return;
    }
    progress += speed;
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const simplex = noise.simplex3(
          (progress + x) / (width * 1.5),
          progress + y / (height * 1.5),
          progress,
        );
        context.fillStyle = `hsl(${(1360 * Math.abs(simplex)) % 360},100%,73%)`;
        context.fillRect(x * resolution, y * resolution, resolution, resolution);
      }
    }
    requestId = requestAnimationFrame(draw);
  };

  draw();
  setSize();
};

const hideLoading = (): void => {
  if (requestId !== undefined) {
    cancelAnimationFrame(requestId);
    requestId = undefined;
  }
  for (const canvas of document.querySelectorAll('.loading canvas')) {
    canvas.remove();
  }
  loading.style.display = 'none';
};

const errors = element<HTMLParagraphElement>('p.errors');
const showError = (content: unknown): void => {
  errors.textContent = errorMessage(content);
  errors.style.display = 'block';
};
const hideError = (): void => {
  errors.textContent = '';
  errors.style.display = 'none';
};
errors.addEventListener('click', hideError);

const runWorker = <TRequest, TResponse extends object>(
  workerPath: string,
  payload: TRequest,
): Promise<TResponse> => new Promise((resolve, reject) => {
  const worker = new Worker(workerPath);
  const stop = (): void => {
    void worker.terminate();
  };

  worker.addEventListener('message', (event: MessageEvent<WorkerResult<TResponse>>) => {
    stop();
    if (!event.data.success) {
      reject(new Error(event.data.error));
      return;
    }
    resolve(event.data);
  }, { once: true });
  worker.addEventListener('error', (event: ErrorEvent) => {
    stop();
    reject(new Error(event.message || errorMessage(event.error)));
  }, { once: true });
  worker.postMessage(payload);
});

const parsePads = async (): Promise<void> => {
  showLoading();
  try {
    const { pads } = await runWorker<ParsePadsTask, { pads: PadInfo[] }>(
      './build/src/workers/parsePads.js',
      { root: state.root },
    );
    for (const pad of pads) {
      state.pads[pad.label] = {
        ...(state.pads[pad.label] ?? pad),
        ...pad,
        convert: false,
        remove: false,
      };
    }
    renderPads();
  } catch (error) {
    showError(error);
  } finally {
    hideLoading();
  }
};

const encodePads = async (task: EncodePadsTask): Promise<void> => {
  await runWorker<EncodePadsTask, Record<never, never>>(
    './build/src/workers/encodePads.js',
    task,
  );
};

const encodeFileAsync = (task: EncodeFileTask): Promise<{ pad: EncodeFileTask['pad']; size: number }> => (
  runWorker<EncodeFileTask, { pad: EncodeFileTask['pad']; size: number }>(
    './build/src/workers/encodeFile.js',
    task,
  )
);

const removeFileAsync = (task: RemoveFileTask): Promise<{ pad: PadInfo }> => (
  runWorker<RemoveFileTask, { pad: PadInfo }>('./build/src/workers/removeFile.js', task)
);

const saveState = async (): Promise<void> => {
  await runWorker<SaveStateTask, Record<never, never>>(
    './build/src/workers/saveState.js',
    { root: state.root, state },
  );
};

const loadState = async ({ root }: LoadStateTask): Promise<void> => {
  try {
    const { state: loaded } = await runWorker<LoadStateTask, { state: AppState }>(
      './build/src/workers/loadState.js',
      { root },
    );
    state = {
      ...state,
      ...loaded,
      root: state.root,
    };
    renderPads();
  } catch (_error) {
    void parsePads();
  }
};

const write = element<HTMLButtonElement>('button.write-card');
let writing = false;
write.addEventListener('click', async () => {
  if (writing) {
    return;
  }

  writing = true;
  write.disabled = true;
  showLoading();

  const directory = `${state.root}/ROLAND/SP-404SX/SMPL/`;
  try {
    const conversionTasks = Object.values(state.pads)
      .filter((pad) => pad.convert || pad.channels === 'Convert')
      .map((pad) => {
        const channels = pad.channels === 'Mono' || pad.channels === 'Convert' ? 'Mono' : 'Stereo';
        const file = pad.convert ? pad.externalFile : `${directory}${pad.filename}`;
        if (!file) {
          throw new Error(`No source file for pad ${pad.label}.`);
        }
        return encodeFileAsync({
          file,
          directory,
          pad: { label: pad.label, filename: pad.filename, channels },
        });
      });

    const converted = await Promise.all(conversionTasks);
    for (const { pad, size } of converted) {
      const previous = state.pads[pad.label];
      if (!previous) {
        throw new Error(`Unknown converted pad: ${pad.label}`);
      }
      state.pads[pad.label] = {
        ...previous,
        channels: pad.channels,
        convert: false,
        available: false,
        size,
        originalSampleEnd: size,
        userSampleEnd: size,
      };
    }

    const removalTasks = Object.values(state.pads)
      .filter((pad) => pad.remove)
      .map((pad) => removeFileAsync({
        file: `${directory}${pad.filename}`,
        pad,
      }));

    const removed = await Promise.all(removalTasks);
    for (const { pad } of removed) {
      const previous = state.pads[pad.label];
      if (!previous) {
        throw new Error(`Unknown removed pad: ${pad.label}`);
      }
      state.pads[pad.label] = {
        ...previous,
        available: true,
        originalSampleStart: 512,
        originalSampleEnd: 512,
        userSampleStart: 512,
        userSampleEnd: 512,
        volume: 127,
        lofi: false,
        loop: false,
        gate: true,
        reverse: false,
        format: 'WAVE',
        channels: 2,
        tempoMode: 'Off',
        originalTempo: 120,
        userTempo: 120,
        convert: false,
        remove: false,
      };
    }

    await encodePads({
      file: state.padInfo,
      directory,
      pads: Object.values(state.pads),
    });
    await saveState();
    void parsePads();
  } catch (error) {
    hideLoading();
    showError(error);
  } finally {
    writing = false;
    write.disabled = false;
  }
});

const setExternalFile = (filePath: string, size = 0): void => {
  const pad = currentPad();
  pad.convert = true;
  pad.available = false;
  pad.externalFile = filePath;
  pad.externalFileSize = size;
  renderPads();
};

const togglePicker = (show: boolean): void => {
  element<HTMLDivElement>('.right .top .bank-selector').style.display = show ? 'flex' : 'none';
  element<HTMLDivElement>('.right .top .folder-selector').style.display = show ? 'none' : 'flex';
  element<HTMLButtonElement>('.right .bottom .write-card').style.display = show ? 'block' : 'none';

  for (const bank of document.querySelectorAll('.right .pad-list')) {
    bank.classList.remove('open');
  }
  element<HTMLDivElement>(`.right .pad-list.${state.currentBank}`).classList.add('open');
};

type ToggleField = 'lofi' | 'gate' | 'loop' | 'reverse';
const onChange = (field: ToggleField) => (): void => {
  const pad = currentPad();
  pad[field] = !pad[field];
};

const renderLeft = (label: string): void => {
  const pad = state.pads[label];
  if (!pad) {
    return;
  }
  state.currentPad = label;

  const left = element<HTMLDivElement>('.left');
  left.replaceWith(left.cloneNode(true));
  const currentLeft = element<HTMLDivElement>('.left');
  currentLeft.dataset.label = label;
  currentLeft.classList.remove('startup', 'drop-zone', 'open', 'used');
  currentLeft.classList.add(pad.available ? 'open' : 'used');

  const lofi = element<HTMLInputElement>('input.lofi-button');
  lofi.checked = !pad.lofi;
  lofi.addEventListener('change', onChange('lofi'));

  const gate = element<HTMLInputElement>('input.gate-button');
  gate.checked = !pad.gate;
  gate.addEventListener('change', onChange('gate'));

  const loop = element<HTMLInputElement>('input.loop-button');
  loop.checked = !pad.loop;
  loop.addEventListener('change', onChange('loop'));

  const reverse = element<HTMLInputElement>('input.reverse-off-button');
  reverse.checked = !pad.reverse;
  reverse.addEventListener('change', onChange('reverse'));

  const channels = element<HTMLInputElement>('input.mono-stereo-button');
  channels.checked = pad.channels === 'Mono' || pad.channels === 'Convert';
  if (pad.channels === 'Mono') {
    channels.disabled = true;
    channels.readOnly = true;
  } else {
    channels.disabled = false;
    channels.readOnly = false;
    channels.addEventListener('change', () => {
      currentPad().channels = channels.checked ? 'Convert' : 'Stereo';
    });
  }

  const tempoMode = element<HTMLSelectElement>('select.tempo-mode');
  tempoMode.value = pad.tempoMode;
  tempoMode.addEventListener('change', () => {
    currentPad().tempoMode = tempoMode.value;
  });

  const bpm = element<HTMLInputElement>('input.bpm');
  bpm.value = String(pad.originalTempo);
  bpm.addEventListener('change', () => {
    currentPad().originalTempo = Number.parseInt(bpm.value, 10);
  });

  const bpmUser = element<HTMLInputElement>('input.bpm-user');
  bpmUser.value = String(pad.userTempo);
  bpmUser.addEventListener('change', () => {
    currentPad().userTempo = Number.parseInt(bpmUser.value, 10);
  });

  const volume = element<HTMLInputElement>('input.volume');
  const volumeNumeric = element<HTMLSpanElement>('.volume-numeric');
  volumeNumeric.textContent = `(${pad.volume})`;
  volume.value = String(pad.volume);
  volume.addEventListener('change', () => {
    volumeNumeric.textContent = `(${volume.value})`;
    currentPad().volume = Number.parseInt(volume.value, 10);
  });

  const samplePath = `${state.root}/ROLAND/SP-404SX/SMPL/${pad.filename}`;
  const audioContext = new AudioContext();
  void fetch(samplePath)
    .then((response) => response.arrayBuffer())
    .then((arrayBuffer) => new Promise<InstanceType<typeof WaveformData>>((resolve, reject) => {
      WaveformData.createFromAudio({
        audio_context: audioContext,
        array_buffer: arrayBuffer,
        scale: 128,
        disable_worker: true,
      }, (error, waveform) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(waveform);
      });
    }))
    .then((waveform) => {
      const canvas = element<HTMLCanvasElement>('#waveform');
      const context = canvas.getContext('2d');
      if (!context) {
        return;
      }
      const scaleY = (amplitude: number, height: number): number => {
        const range = 256;
        const offset = 128;
        return height - ((amplitude + offset) * height) / range;
      };

      context.strokeStyle = '#222831';
      context.beginPath();
      const channel = waveform.channel(0);
      for (let x = 0; x < waveform.length; x += 1) {
        context.lineTo(x + 0.5, scaleY(channel.max_sample(x), canvas.height) + 0.5);
      }
      for (let x = waveform.length - 1; x >= 0; x -= 1) {
        context.lineTo(x + 0.5, scaleY(channel.min_sample(x), canvas.height) + 0.5);
      }
      context.closePath();
      context.stroke();
      context.fill();
    })
    .catch((error) => console.error(error));

  const audio = new Audio(samplePath);
  audio.load();
  const play = element<HTMLButtonElement>('button.play');
  const pause = element<HTMLButtonElement>('button.pause');
  play.disabled = true;
  pause.disabled = true;
  audio.addEventListener('canplaythrough', () => {
    play.disabled = false;
    pause.disabled = false;
  });
  play.addEventListener('click', () => {
    void audio.play().catch((error) => console.error(error));
  });
  pause.addEventListener('click', () => audio.pause());

  element<HTMLInputElement>('input.original-file').value = pad.externalFile ?? '';
  const remove = element<HTMLButtonElement>('button.remove-pad');
  remove.disabled = pad.available;
  remove.addEventListener('click', () => {
    currentPad().remove = !currentPad().remove;
    renderPads();
  });
  remove.textContent = pad.remove ? 'Keep Pad' : 'Remove Pad';

  element<HTMLHeadingElement>('.pad-label').textContent = pad.label;
  element<HTMLHeadingElement>('.file-type').textContent = pad.format;
  element<HTMLHeadingElement>('.duration').textContent = pad.duration
    ? new Date(pad.duration * 1000).toISOString().slice(11, 19)
    : '00:00:00';
  element<HTMLHeadingElement>('.file-size').textContent = pad.size ? formatBytes(pad.size) : 'N/A';

  const dropZone = element<HTMLButtonElement>('.left .drop-zone');
  dropZone.classList.remove('gradient-background');
  dropZone.addEventListener('click', () => ipcRenderer.send('pickFile'));
  dropZone.addEventListener('drop', (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const file = event.dataTransfer?.files.item(0) as (File & { path?: string }) | null;
    if (file?.path) {
      setExternalFile(file.path, file.size);
    }
    dropZone.classList.remove('gradient-background');
  });
  dropZone.addEventListener('dragover', (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dropZone.classList.add('gradient-background');
  });
  dropZone.addEventListener('dragenter', () => dropZone.classList.add('gradient-background'));
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('gradient-background'));
};

const buildPad = (pad: PadInfo): HTMLDivElement => {
  const container = document.createElement('div');
  container.classList.add('pad', `pad-${pad.label.slice(1)}`);
  container.classList.add(pad.label === state.currentPad ? 'selected' : 'pad');
  container.classList.add(pad.available ? 'open-pad' : 'active-pad');
  container.classList.add(pad.convert ? 'add-pad' : 'pad');
  container.classList.add(pad.remove ? 'delete-pad' : 'pad');
  container.textContent = pad.label;
  container.addEventListener('click', () => {
    for (const node of document.querySelectorAll('.right .pad-list .pad')) {
      node.classList.remove('selected');
    }
    container.classList.add('selected');
    renderLeft(pad.label);
  });
  return container;
};

const renderPads = (): void => {
  togglePicker(true);
  for (const bank of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) {
    const container = element<HTMLDivElement>(`.right .middle .bank-${bank}`);
    container.replaceWith(container.cloneNode(false));
  }

  for (const pad of Object.values(state.pads)) {
    element<HTMLDivElement>(`.right .middle .bank-${pad.label[0].toLowerCase()}`).append(buildPad(pad));
  }

  for (const bank of document.querySelectorAll('.pad-list')) {
    bank.classList.remove('open');
  }
  element<HTMLDivElement>(`.pad-list.${state.currentBank}`).classList.add('open');
  element<HTMLSelectElement>('.bank-selector select').value = state.currentBank;
  renderLeft(state.currentPad);
};

element<HTMLButtonElement>('button.choose-folder').addEventListener('click', () => {
  ipcRenderer.send('pickSDCard');
});

element<HTMLSelectElement>('.bank-selector select').addEventListener('change', (event) => {
  const select = event.currentTarget as HTMLSelectElement;
  state.currentBank = select.value;
  for (const bank of document.querySelectorAll('.pad-list')) {
    bank.classList.remove('open');
  }
  element<HTMLDivElement>(`.pad-list.${state.currentBank}`).classList.add('open');
});

ipcRenderer.on('pickSDCard-task-finished', (_event, result: PickSDCardResult) => {
  if (result.error) {
    element<HTMLButtonElement>('button.choose-folder').disabled = false;
    showError(result.error);
    return;
  }
  if (!result.valid || !result.root) {
    element<HTMLButtonElement>('button.choose-folder').disabled = false;
    showError('Not a valid Roland SD Card directory root.');
    return;
  }

  state.root = result.root;
  void parsePads();
});

ipcRenderer.on('pickFile-task-finished', (_event, result: PickFileResult) => {
  if (result.error) {
    showError(result.error);
    return;
  }
  if (!result.file) {
    showError('Not a valid file.');
    return;
  }
  setExternalFile(result.file);
});
