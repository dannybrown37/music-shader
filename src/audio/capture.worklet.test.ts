import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** The audio thread's globals, which is all the worklet needs; a real capture runs in audio.browser.test.ts. */
interface Capture {
  port: { postMessage: (message: { left: Float32Array; right: Float32Array }, transfer: ArrayBuffer[]) => void };
  process: (inputs: Float32Array[][]) => boolean;
}

const BLOCK = 128;
let Processor: new () => Capture;
let capture: Capture;
let posted: { left: Float32Array; right: Float32Array }[];

beforeAll(async () => {
  vi.stubGlobal("sampleRate", 48_000);
  vi.stubGlobal(
    "AudioWorkletProcessor",
    class {
      port = {
        postMessage: (message: { left: Float32Array; right: Float32Array }, transfer: ArrayBuffer[]): void => void posted.push(structuredClone(message, { transfer })),
      };
    },
  );
  vi.stubGlobal("registerProcessor", (name: string, ctor: new () => Capture) => {
    expect(name).toBe("capture");
    Processor = ctor;
  });
  await import("./capture.worklet.ts");
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  posted = [];
  capture = new Processor();
});

const ramp = (from: number): Float32Array => Float32Array.from({ length: BLOCK }, (_, i) => from + i);

describe("capture worklet", () => {
  it("posts a chunk per 1024 frames, with no sample lost or repeated", () => {
    for (let block = 0; block < 16; block++) {
      expect(posted).toHaveLength(Math.floor(block / 8));
      expect(capture.process([[ramp(block * BLOCK), ramp(-block * BLOCK)]])).toBe(true);
    }
    expect(posted).toHaveLength(2);
    expect(posted.flatMap((c) => [...c.left])).toEqual(Array.from({ length: 2048 }, (_, i) => i));
    expect(posted[0].right[BLOCK]).toBe(-BLOCK);
  });

  it("copies a mono input to both sides", () => {
    for (let block = 0; block < 8; block++) capture.process([[ramp(block * BLOCK)]]);
    expect(posted[0].right).toEqual(posted[0].left);
  });

  it.each([
    ["no input", []],
    ["a disconnected input", [[]]],
  ])("stays alive with %s", (_what, inputs) => {
    for (let block = 0; block < 8; block++) expect(capture.process(inputs)).toBe(true);
    expect(posted).toEqual([]);
  });
});
