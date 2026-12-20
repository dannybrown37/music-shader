import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { pad, SR } from "../analysis/test-signals.ts";
import type { AnalyzeRequest, AnalyzeResponse } from "./analysis.worker.ts";

const scope: { onmessage?: (e: { data: AnalyzeRequest }) => void; postMessage: (m: AnalyzeResponse, transfer: Transferable[]) => void } = {
  postMessage: (m, transfer) => void posted.push({ message: m, transfer }),
};
let posted: { message: AnalyzeResponse; transfer: Transferable[] }[];

beforeAll(async () => {
  vi.stubGlobal("self", scope);
  await import("./analysis.worker.ts");
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => (posted = []));

it("posts progress, then the analysis with each of its buffers handed over once", () => {
  scope.onmessage!({ data: { left: pad(2), right: null, sampleRate: SR } });
  const last = posted.at(-1)!;
  if (last.message.type !== "done") throw new Error(`ended with ${last.message.type}`);
  expect(posted.slice(0, -1).map((p) => p.message.type)).toEqual(Array(posted.length - 1).fill("progress"));
  expect(posted.length).toBeGreaterThan(1);
  expect(last.message.analysis.duration).toBeCloseTo(2, 1);
  expect(last.transfer).toContain(last.message.analysis.mel.buffer);
  expect(new Set(last.transfer).size).toBe(last.transfer.length);
});

it("posts a failure as an error message rather than dying silently", () => {
  scope.onmessage!({ data: { left: null as unknown as Float32Array, right: null, sampleRate: SR } });
  expect(posted.at(-1)?.message).toEqual({ type: "error", message: expect.stringMatching(/null/) });
});
