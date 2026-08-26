import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { errorMessage } from '../src/errors';

type DevToolsTarget = {
  type: string;
  webSocketDebuggerUrl?: string;
};

type CdpResponse = {
  id?: number;
  result?: unknown;
  error?: { message?: string };
};

type RuntimeEvaluateResult = {
  result?: { value?: unknown; description?: string };
  exceptionDetails?: {
    text?: string;
    exception?: { description?: string };
  };
};

type RuntimeProbe = {
  title: string;
  nodeIntegration: boolean;
  rendererBankChange: boolean;
  padCount: number;
  b5HasAvailable: boolean;
  b5HasLegacyAvaliable: boolean;
  padInfoBytes: number;
  outputBytes: number;
  wav: {
    channels?: number;
    sampleRate?: number;
    bitsPerSample?: number;
    device?: string;
    sampleIndex?: number;
    sampleLabel?: string;
    dataOffset: number;
  };
};

const startupTimeoutMs = (): number => {
  const configured = process.env.SUPER_PADS_RUNTIME_TIMEOUT_MS;
  if (!configured) {
    return 30_000;
  }

  const value = Number(configured);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('SUPER_PADS_RUNTIME_TIMEOUT_MS must be a positive integer.');
  }
  return value;
};

const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, milliseconds);
});

const tail = (value: string): string => value.slice(-4_000);

const waitForPageTarget = async (
  port: number,
  child: ChildProcess,
  output: () => string,
  timeoutMs: number,
): Promise<DevToolsTarget> => {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Packaged app exited before DevTools became ready.\n${tail(output())}`);
    }

    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const targets = await response.json() as DevToolsTarget[];
        const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
        if (page) {
          return page;
        }
      }
    } catch (error) {
      lastError = error;
    }

    await sleep(100);
  }

  const suffix = lastError ? ` Last connection error: ${errorMessage(lastError)}.` : '';
  throw new Error(`Packaged app did not expose a renderer page within ${timeoutMs}ms.${suffix}\n${tail(output())}`);
};

const connect = async (url: string): Promise<WebSocket> => new Promise((resolve, reject) => {
  const socket = new WebSocket(url);
  socket.addEventListener('open', () => resolve(socket), { once: true });
  socket.addEventListener('error', () => reject(new Error('Could not connect to Electron DevTools.')), { once: true });
});

const waitForRenderer = async (cdp: CdpSession, timeoutMs: number): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const evaluation = await cdp.call<RuntimeEvaluateResult>('Runtime.evaluate', {
        expression: "document.readyState === 'complete' && Boolean(document.querySelector('.bank-selector select'))",
        returnByValue: true,
      });
      if (evaluation.result?.value === true) {
        return;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(100);
  }

  const suffix = lastError ? ` Last DevTools error: ${errorMessage(lastError)}.` : '';
  throw new Error(`Renderer did not become ready within ${timeoutMs}ms.${suffix}`);
};

class CdpSession {
  private nextId = 1;
  private readonly pending = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (reason: Error) => void;
  }>();

  public constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as CdpResponse;
      if (message.id === undefined) {
        return;
      }

      const request = this.pending.get(message.id);
      if (!request) {
        return;
      }
      this.pending.delete(message.id);

      if (message.error) {
        request.reject(new Error(message.error.message ?? 'DevTools command failed.'));
        return;
      }
      request.resolve(message.result);
    });
    socket.addEventListener('error', () => this.failPending('DevTools connection failed.'));
    socket.addEventListener('close', () => this.failPending('DevTools connection closed.'));
  }

  public call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const id = this.nextId;
    this.nextId += 1;

    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  public close(): void {
    this.socket.close();
  }

  private failPending(message: string): void {
    for (const request of this.pending.values()) {
      request.reject(new Error(message));
    }
    this.pending.clear();
  }
}

const stopProcessTree = (child: ChildProcess): void => {
  if (!child.pid || child.exitCode !== null) {
    return;
  }

  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
};

const pageProbe = String.raw`(async () => {
  const assert = (condition, message) => {
    if (!condition) {
      throw new Error(message);
    }
  };
  const select = document.querySelector('.bank-selector select');
  assert(select, 'Missing bank selector.');
  select.value = 'bank-b';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  const bankB = document.querySelector('.pad-list.bank-b');
  assert(bankB && bankB.classList.contains('open'), 'Renderer bank-change listener did not run.');

  assert(typeof require === 'function', 'Renderer nodeIntegration is unavailable.');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { Buffer } = require('node:buffer');
  const { AudioPadInfo } = require('@uttori/audio-padinfo');
  const { AudioWAV } = require('@uttori/audio-wave');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'super-pads-runtime-page-'));
  const directory = path.join(root, 'ROLAND', 'SP-404SX', 'SMPL');
  const input = path.join(root, 'input.wav');
  const output = path.join(directory, 'B0000005.WAV');

  const runWorker = (workerPath, payload) => new Promise((resolve, reject) => {
    const worker = new Worker(workerPath);
    const stop = () => { void worker.terminate(); };
    worker.addEventListener('message', (event) => {
      stop();
      if (!event.data || !event.data.success) {
        reject(new Error(event.data && event.data.error ? event.data.error : 'Worker failed.'));
        return;
      }
      resolve(event.data);
    }, { once: true });
    worker.addEventListener('error', (event) => {
      stop();
      reject(new Error(event.message || 'Worker error.'));
    }, { once: true });
    worker.postMessage(payload);
  });

  try {
    fs.mkdirSync(directory, { recursive: true });
    const sampleRate = 44100;
    const channels = 2;
    const bitsPerSample = 16;
    const frameCount = sampleRate / 10;
    const blockAlign = channels * (bitsPerSample / 8);
    const dataSize = frameCount * blockAlign;
    const wav = Buffer.alloc(44 + dataSize);
    wav.write('RIFF', 0, 4, 'ascii');
    wav.writeUInt32LE(36 + dataSize, 4);
    wav.write('WAVE', 8, 4, 'ascii');
    wav.write('fmt ', 12, 4, 'ascii');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(channels, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * blockAlign, 28);
    wav.writeUInt16LE(blockAlign, 32);
    wav.writeUInt16LE(bitsPerSample, 34);
    wav.write('data', 36, 4, 'ascii');
    wav.writeUInt32LE(dataSize, 40);
    fs.writeFileSync(input, wav);

    const pads = Array.from({ length: 120 }, (_, index) => ({
      label: AudioPadInfo.getPadLabel(index),
      channels: index % 2 === 0 ? 'Stereo' : 'Mono',
    }));
    await runWorker('./build/src/workers/encodePads.js', {
      file: 'PAD_INFO.BIN',
      directory,
      pads,
    });
    const parsed = await runWorker('./build/src/workers/parsePads.js', { root });
    const b5 = parsed.pads.find((pad) => pad.label === 'B5');
    assert(b5, 'B5 was not parsed from PAD_INFO.BIN.');

    await runWorker('./build/src/workers/encodeFile.js', {
      file: input,
      directory,
      pad: { label: 'B5', filename: 'B0000005.WAV', channels: 'Mono' },
    });
    const outputBuffer = fs.readFileSync(output);
    const wave = AudioWAV.fromFile(outputBuffer);
    const format = wave.chunks.find((chunk) => chunk.type === 'format');
    const roland = wave.chunks.find((chunk) => chunk.type === 'roland');
    assert(format && roland, 'Converted WAV is missing format or Roland chunks.');

    return {
      title: document.title,
      nodeIntegration: typeof require === 'function',
      rendererBankChange: bankB.classList.contains('open'),
      padCount: parsed.pads.length,
      b5HasAvailable: typeof b5.available === 'boolean',
      b5HasLegacyAvaliable: Object.hasOwn(b5, 'avaliable'),
      padInfoBytes: fs.statSync(path.join(directory, 'PAD_INFO.BIN')).size,
      outputBytes: outputBuffer.length,
      wav: {
        channels: format.value.channels,
        sampleRate: format.value.sampleRate,
        bitsPerSample: format.value.bitsPerSample,
        device: roland.value.device,
        sampleIndex: roland.value.sampleIndex,
        sampleLabel: roland.value.sampleLabel,
        dataOffset: 12 + format.chunk.length + roland.chunk.length + 8,
      },
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})()`;

const assertProbe = (probe: RuntimeProbe): void => {
  assert.equal(probe.title, 'Super Pads');
  assert.equal(probe.nodeIntegration, true);
  assert.equal(probe.rendererBankChange, true);
  assert.equal(probe.padCount, 120);
  assert.equal(probe.b5HasAvailable, true);
  assert.equal(probe.b5HasLegacyAvaliable, false);
  assert.equal(probe.padInfoBytes, 120 * 32);
  assert.ok(probe.outputBytes > 512);
  assert.equal(probe.wav.channels, 1);
  assert.equal(probe.wav.sampleRate, 44100);
  assert.equal(probe.wav.bitsPerSample, 16);
  assert.equal(probe.wav.device, 'roifspsx');
  assert.equal(probe.wav.sampleIndex, 16);
  assert.equal(probe.wav.sampleLabel, 'B5');
  assert.equal(probe.wav.dataOffset, 512);
};

const run = async (): Promise<void> => {
  const [input] = process.argv.slice(2);
  if (!input || process.argv.length !== 3) {
    throw new Error('Usage: node check-packaged-runtime.js <packaged-electron-executable>');
  }

  const executable = path.resolve(input);
  if (!fs.statSync(executable).isFile()) {
    throw new Error(`Packaged Electron executable is not a file: ${executable}`);
  }

  const timeoutMs = startupTimeoutMs();
  const port = await new Promise<number>((resolve, reject) => {
    const listener = require('node:net').createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address();
      if (!address || typeof address === 'string') {
        listener.close();
        reject(new Error('Could not allocate a loopback DevTools port.'));
        return;
      }
      listener.close((error?: Error) => error ? reject(error) : resolve(address.port));
    });
  });
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'super-pads-runtime-'));
  const userData = path.join(tempRoot, 'user-data');
  fs.mkdirSync(userData);

  let output = '';
  let child: ChildProcess | undefined;
  let cdp: CdpSession | undefined;
  let probe: RuntimeProbe | undefined;
  try {
    child = spawn(executable, [
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${userData}`,
      '--no-first-run',
    ], {
      cwd: path.dirname(executable),
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const appendOutput = (chunk: Buffer): void => {
      output += chunk.toString();
    };
    child.stdout?.on('data', appendOutput);
    child.stderr?.on('data', appendOutput);

    const page = await waitForPageTarget(port, child, () => output, timeoutMs);
    const socket = await connect(page.webSocketDebuggerUrl as string);
    cdp = new CdpSession(socket);
    await waitForRenderer(cdp, timeoutMs);
    const evaluation = await cdp.call<RuntimeEvaluateResult>('Runtime.evaluate', {
      expression: pageProbe,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evaluation.exceptionDetails) {
      throw new Error(
        evaluation.exceptionDetails.exception?.description
        ?? evaluation.exceptionDetails.text
        ?? 'Renderer runtime probe failed.',
      );
    }
    probe = evaluation.result?.value as RuntimeProbe | undefined;
    if (!probe) {
      throw new Error(evaluation.result?.description ?? 'Renderer runtime probe returned no value.');
    }
    assertProbe(probe);
  } finally {
    cdp?.close();
    if (child) {
      stopProcessTree(child);
    }
    // ponytail: one stdlib retry covers Windows Chromium profile-handle release;
    // increase only if a measured host still leaves this test-owned temp root locked.
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 1 });
  }

  if (!probe) {
    throw new Error('Renderer runtime probe did not produce a result.');
  }
  console.log(JSON.stringify({ success: true, executable, probe }, null, 2));
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
