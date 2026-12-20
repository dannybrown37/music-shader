import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sine, SR } from "../analysis/test-signals.ts";
import { LiveRecorder } from "./recorder.ts";
import { exportVideo } from "./video.ts";
import type { ExportJob } from "./video.ts";

type Picker = (opts: { suggestedName: string }) => Promise<unknown>;

function usePicker(picker: Picker | undefined): void {
  vi.stubGlobal("showSaveFilePicker", picker);
}

/** A save dialog that writes to a real file in the browser's private file system. */
async function savedFile(name: string): Promise<{ picker: Picker; read: () => Promise<File>; suggested: string[] }> {
  const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
  const suggested: string[] = [];
  return {
    suggested,
    picker: async (opts) => {
      suggested.push(opts.suggestedName);
      return handle;
    },
    read: () => handle.getFile(),
  };
}

function captureDownloads(): { name: string; blob: Promise<Blob> }[] {
  const downloads: { name: string; blob: Promise<Blob> }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: fetch(this.href).then((r) => r.blob()) });
  });
  return downloads;
}

const cancelled: Picker = () => Promise.reject(new DOMException("closed", "AbortError"));
const refused: Picker = () => Promise.reject(new DOMException("no gesture", "SecurityError"));

function drawing(): { canvas: HTMLCanvasElement; paint: (color: string) => void } {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext("2d")!;
  return {
    canvas,
    paint: (color) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 320, 180);
    },
  };
}

function job(over: Partial<ExportJob> = {}): { job: ExportJob; times: number[]; progress: number[] } {
  const audio = new AudioBuffer({ length: 4 * SR, numberOfChannels: 2, sampleRate: SR });
  for (const c of [0, 1]) audio.copyToChannel(new Float32Array(sine(440, 4)), c);
  const { canvas, paint } = drawing();
  const times: number[] = [];
  const progress: number[] = [];
  return {
    times,
    progress,
    job: {
      canvas,
      audio,
      width: 320,
      height: 180,
      fps: 10,
      start: 1,
      end: 3,
      quality: "very high",
      fileName: "clip.mp4",
      mode: "save",
      renderFrame: (t) => {
        times.push(t);
        paint(`hsl(${t * 90}, 100%, 50%)`);
      },
      onProgress: (p) => progress.push(p),
      signal: new AbortController().signal,
      ...over,
    },
  };
}

async function describeMp4(blob: Blob): Promise<{ video: number[]; seconds: number; audioRate: number }> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const video = (await input.getPrimaryVideoTrack())!;
  const audio = (await input.getPrimaryAudioTrack())!;
  return { video: [video.displayWidth, video.displayHeight], seconds: await video.computeDuration(), audioRate: audio.numberOfChannels };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("exportVideo", () => {
  it("renders every frame of the range in order and streams the file to the picked place", async () => {
    const file = await savedFile("export.mp4");
    usePicker(file.picker);
    const { job: j, times, progress } = job();
    expect(await exportVideo(j)).toBeNull();
    expect(file.suggested).toEqual(["clip.mp4"]);
    expect(times).toHaveLength(20);
    times.forEach((t, i) => expect(t).toBeCloseTo(1 + i / 10, 6));
    expect(progress).toEqual([0.05, 0.55]);
    const made = await describeMp4(await file.read());
    expect(made).toMatchObject({ video: [320, 180], audioRate: 2 });
    expect(made.seconds).toBeCloseTo(2, 1);
  });

  it.each([
    ["has no save dialog", undefined],
    ["refuses the dialog", refused],
  ])("downloads the file when the browser %s", async (_what, picker) => {
    usePicker(picker);
    const downloads = captureDownloads();
    await exportVideo(job({ end: 1.5 }).job);
    expect(downloads.map((d) => d.name)).toEqual(["clip.mp4"]);
    expect((await describeMp4(await downloads[0].blob)).seconds).toBeCloseTo(0.5, 1);
  });

  it("renders nothing when the dialog is closed", async () => {
    usePicker(cancelled);
    const { job: j, times } = job();
    await expect(exportVideo(j)).rejects.toMatchObject({ name: "AbortError" });
    expect(times).toEqual([]);
  });

  it("passes on an unexpected dialog failure", async () => {
    usePicker(() => Promise.reject(new TypeError("boom")));
    await expect(exportVideo(job().job)).rejects.toThrow("boom");
  });

  it("stops at the next frame when cancelled, and releases the footage decoder", async () => {
    const abort = new AbortController();
    const done = vi.fn();
    const next = vi.fn(() => Promise.resolve());
    const prepare = vi.fn(() => Promise.resolve({ next, done }));
    const { job: j, times } = job({ mode: "buffer", signal: abort.signal, prepare });
    const paint = j.renderFrame;
    j.renderFrame = (t, dt): void => {
      paint(t, dt);
      if (times.length === 3) abort.abort();
    };
    await expect(exportVideo(j)).rejects.toMatchObject({ name: "AbortError" });
    expect(times).toHaveLength(3);
    expect(next).toHaveBeenCalledTimes(3);
    expect(done).toHaveBeenCalledOnce();
  });

  it("says so when no codec can encode the size, and discards the file it opened", async () => {
    const abort = vi.fn(() => Promise.resolve());
    const writable = Object.assign(new WritableStream(), { abort });
    usePicker(() => Promise.resolve({ createWritable: () => Promise.resolve(writable) }));
    await expect(exportVideo(job({ width: 100_000, height: 100_000 }).job)).rejects.toThrow("can't encode 100000×100000 video");
    expect(abort).toHaveBeenCalledOnce();
  });
});

describe("LiveRecorder", () => {
  async function record(): Promise<LiveRecorder> {
    const { canvas, paint } = drawing();
    const ctx = new AudioContext();
    const out = ctx.createMediaStreamDestination();
    const tone = ctx.createOscillator();
    tone.connect(out);
    tone.start();
    const rec = await LiveRecorder.start(canvas, out.stream, "set");
    for (let i = 0; i < 15; i++) {
      paint(i % 2 ? "#f00" : "#00f");
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(rec.seconds).toBeGreaterThan(0.7);
    await rec.stop();
    await rec.stop();
    await ctx.close();
    return rec;
  }

  it("streams picture and sound to the picked file", async () => {
    const file = await savedFile("live.bin");
    usePicker(file.picker);
    const rec = await record();
    expect(file.suggested).toEqual([rec.fileName]);
    expect(rec.fileName).toMatch(/^set\.(mp4|webm)$/);
    expect((await describeMp4(await file.read())).video).toEqual([320, 180]);
  });

  it.each([
    ["has no save dialog", undefined],
    ["refuses the dialog", refused],
  ])("downloads the recording when the browser %s", async (_what, picker) => {
    usePicker(picker);
    const downloads = captureDownloads();
    const rec = await record();
    expect(downloads.map((d) => d.name)).toEqual([rec.fileName]);
    expect((await describeMp4(await downloads[0].blob)).video).toEqual([320, 180]);
  });

  it.each([
    ["the dialog is closed", cancelled, { name: "AbortError" }],
    ["the dialog breaks", () => Promise.reject(new TypeError("boom")), { name: "TypeError" }],
  ])("doesn't start when %s", async (_what, picker, error) => {
    usePicker(picker);
    await expect(LiveRecorder.start(drawing().canvas, null, "set")).rejects.toMatchObject(error);
  });

  it("says so when the browser has no recording format", async () => {
    vi.spyOn(MediaRecorder, "isTypeSupported").mockReturnValue(false);
    await expect(LiveRecorder.start(drawing().canvas, null, "set")).rejects.toThrow("can't record video");
  });
});
