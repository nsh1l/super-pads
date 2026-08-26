import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { AudioPadInfo } from '@uttori/audio-padinfo';
import { AudioWAV } from '@uttori/audio-wave';
import type { PadInfo, PadInput, WorkerResult } from '../src/types';

const makeInputWav = (file: string): void => {
  const sampleRate = 44100;
  const channels = 2;
  const bitsPerSample = 16;
  const frameCount = sampleRate / 10;
  const blockAlign = channels * (bitsPerSample / 8);
  const dataSize = frameCount * blockAlign;
  const output = Buffer.alloc(44 + dataSize);

  output.write('RIFF', 0, 4, 'ascii');
  output.writeUInt32LE(36 + dataSize, 4);
  output.write('WAVE', 8, 4, 'ascii');
  output.write('fmt ', 12, 4, 'ascii');
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(channels, 22);
  output.writeUInt32LE(sampleRate, 24);
  output.writeUInt32LE(sampleRate * blockAlign, 28);
  output.writeUInt16LE(blockAlign, 32);
  output.writeUInt16LE(bitsPerSample, 34);
  output.write('data', 36, 4, 'ascii');
  output.writeUInt32LE(dataSize, 40);

  fs.writeFileSync(file, output);
};

type WorkerHandler = (event: { data: unknown }) => void | Promise<void>;
type WorkerRequire = (moduleName: string) => unknown;
type WorkerContext = {
  Buffer: typeof Buffer;
  console: Console;
  clearTimeout: typeof clearTimeout;
  postMessage: (message: unknown) => void;
  require: WorkerRequire;
  setTimeout: typeof setTimeout;
  onmessage?: WorkerHandler;
};

const invokeWorker = async <T extends object>(
  workerFile: string,
  data: unknown,
  overrides: Partial<WorkerContext> = {},
): Promise<WorkerResult<T>> => {
  const messages: unknown[] = [];
  const workerRequire = createRequire(workerFile);
  const context: WorkerContext = {
    Buffer,
    console,
    clearTimeout,
    postMessage: (message) => messages.push(message),
    require: workerRequire,
    setTimeout,
    ...overrides,
  };

  vm.runInNewContext(fs.readFileSync(workerFile, 'utf8'), context, { filename: workerFile });
  if (!context.onmessage) {
    throw new Error(`Worker did not register onmessage: ${workerFile}`);
  }
  await context.onmessage({ data });
  assert.equal(messages.length, 1, 'worker should post exactly one result');
  return messages[0] as WorkerResult<T>;
};

const expectSuccess = <T extends object>(result: WorkerResult<T>): T => {
  if (!result.success) {
    assert.fail(result.error);
  }
  return result;
};

const run = async (): Promise<void> => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'super-pads-check-'));
  const directory = path.join(root, 'ROLAND', 'SP-404SX', 'SMPL');
  const input = path.join(root, 'input.wav');
  const output = path.join(directory, 'B0000005.WAV');
  const worker = path.resolve(__dirname, '..', 'src', 'workers', 'encodeFile.js');

  try {
    fs.mkdirSync(directory, { recursive: true });
    makeInputWav(input);

    const encoded = expectSuccess(await invokeWorker<{ pad: { label: string }; size: number }>(worker, {
      file: input,
      directory,
      pad: { label: 'B5', filename: 'B0000005.WAV', channels: 'Stereo' },
    }));
    assert.equal(encoded.pad.label, 'B5');
    assert.equal(fs.existsSync(output), true);

    let parsed = AudioWAV.fromFile(fs.readFileSync(output));
    assert.deepEqual(parsed.chunks.map((chunk) => chunk.type), ['header', 'format', 'roland', 'data']);
    const format = parsed.chunks.find((chunk) => chunk.type === 'format');
    const roland = parsed.chunks.find((chunk) => chunk.type === 'roland');
    assert.ok(format);
    assert.ok(roland);
    assert.equal(format.value.channels, 2);
    assert.equal(format.value.sampleRate, 44100);
    assert.equal(format.value.bitsPerSample, 16);
    assert.equal(roland.value.device, 'roifspsx');
    assert.equal(roland.value.sampleIndex, 16);
    assert.equal(roland.value.sampleLabel, 'B5');
    const dataHeaderOffset = 12 + format.chunk.length + roland.chunk.length;
    assert.equal(dataHeaderOffset + 8, 512);
    assert.equal(fs.readFileSync(output).subarray(dataHeaderOffset, dataHeaderOffset + 4).toString('ascii'), 'data');

    expectSuccess(await invokeWorker<{ pad: { label: string }; size: number }>(worker, {
      file: output,
      directory,
      pad: { label: 'B5', filename: 'B0000005.WAV', channels: 'Mono' },
    }));
    assert.equal(fs.existsSync(output), true);

    parsed = AudioWAV.fromFile(fs.readFileSync(output));
    assert.deepEqual(parsed.chunks.map((chunk) => chunk.type), ['header', 'format', 'roland', 'data']);
    const monoFormat = parsed.chunks.find((chunk) => chunk.type === 'format');
    const monoRoland = parsed.chunks.find((chunk) => chunk.type === 'roland');
    assert.ok(monoFormat);
    assert.ok(monoRoland);
    assert.equal(monoFormat.value.channels, 1);
    assert.equal(monoFormat.value.sampleRate, 44100);
    assert.equal(monoFormat.value.bitsPerSample, 16);
    assert.equal(monoRoland.value.device, 'roifspsx');
    assert.equal(monoRoland.value.sampleLabel, 'B5');
    assert.equal(12 + monoFormat.chunk.length + monoRoland.chunk.length + 8, 512);

    const failedInput = Buffer.from('not a WAV file');
    fs.writeFileSync(output, failedInput);
    const failed = await invokeWorker(worker, {
      file: output,
      directory,
      pad: { label: 'B5', filename: 'B0000005.WAV', channels: 'Mono' },
    }, { console: { ...console, error: () => {} } });
    assert.equal(failed.success, false);
    assert.deepEqual(fs.readFileSync(output), failedInput);
    assert.equal(fs.readdirSync(directory).some((entry) => entry.startsWith('.super-pads-')), false);

    const originalOutput = Buffer.from('existing destination');
    fs.writeFileSync(output, originalOutput);
    const failingAudioWaveRequire: WorkerRequire = (moduleName: string): unknown => {
      if (moduleName === '@uttori/audio-wave') {
        return { AudioWAV: { fromFile: () => { throw new Error('test reconstruction failure'); } } };
      }
      return createRequire(worker)(moduleName);
    };
    const failedReconstruction = await invokeWorker(worker, {
      file: input,
      directory,
      pad: { label: 'B5', filename: 'B0000005.WAV', channels: 'Mono' },
    }, { require: failingAudioWaveRequire, console: { ...console, error: () => {} } });
    assert.equal(failedReconstruction.success, false);
    assert.deepEqual(fs.readFileSync(output), originalOutput);
    assert.equal(fs.readdirSync(directory).some((entry) => entry.startsWith('.super-pads-')), false);

    const padInfoWorker = path.resolve(__dirname, '..', 'src', 'workers', 'encodePads.js');
    const pads: PadInput[] = Array.from({ length: 120 }, (_, index) => ({
      label: AudioPadInfo.getPadLabel(index),
      channels: index % 2 === 0 ? 'Stereo' : 'Mono',
    }));
    expectSuccess(await invokeWorker(padInfoWorker, {
      file: 'PAD_INFO.BIN',
      directory,
      pads,
    }));
    const padInfo = fs.readFileSync(path.join(directory, 'PAD_INFO.BIN'));
    assert.equal(padInfo.length, 120 * 32);
    const parsedPads = AudioPadInfo.fromFile(padInfo).pads;
    assert.equal(parsedPads.length, 120);
    assert.equal(parsedPads[0].label, 'A1');
    assert.equal(parsedPads[16].label, 'B5');
    assert.equal(parsedPads[119].label, 'J12');

    const parsePadsWorker = path.resolve(__dirname, '..', 'src', 'workers', 'parsePads.js');
    const parsedAppPads = expectSuccess(await invokeWorker<{ pads: PadInfo[] }>(parsePadsWorker, { root }, {
      console: { ...console, error: () => {} },
    }));
    const b5 = parsedAppPads.pads.find((pad) => pad.label === 'B5');
    assert.ok(b5);
    assert.equal(typeof b5.available, 'boolean');
    assert.equal(Object.hasOwn(b5, 'avaliable'), false);

    const parseFailure = await invokeWorker(parsePadsWorker, { root: path.join(root, 'missing') }, {
      console: { ...console, error: () => {} },
    });
    assert.equal(parseFailure.success, false);
    if (!parseFailure.success) {
      assert.ok(parseFailure.error);
    }

    console.log('worker pipeline check passed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
