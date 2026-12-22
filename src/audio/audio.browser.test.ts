import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { melody, pad, sine, SR } from "../analysis/test-signals.ts";
import { analyzeTrack } from "../analysis/track.ts";
import { ANALYSIS_VERSION } from "../analysis/types.ts";
import { encodeWav } from "../test-song.ts";
import { analyzeInWorker } from "./analyze.ts";
import { cacheKey, loadCachedAnalysis, saveCachedAnalysis } from "./cache.ts";
import { LiveInput } from "./live-input.ts";
import { Player } from "./player.ts";

function buffer(...channels: Float32Array[]): AudioBuffer {
  const b = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: SR });
  channels.forEach((c, i) => b.copyToChannel(new Float32Array(c), i));
  return b;
}

describe("Player", () => {
  let player: Player;
  beforeEach(() => (player = new Player()));
  afterEach(() => player.ctx.close());

  it("leaves the audio device alone until there's something to play", async () => {
    const open = vi.spyOn(window, "AudioContext");
    try {
      const idle = new Player();
      await idle.play();
      expect(idle.time).toBe(0);
      expect(open).not.toHaveBeenCalled();
      const { ctx } = idle;
      expect(idle.output.context).toBe(ctx);
      expect(open).toHaveBeenCalledOnce();
      await ctx.close();
    } finally {
      open.mockRestore();
    }
  });

  it("does nothing without a song", async () => {
    await player.play();
    expect(player).toMatchObject({ playing: false, duration: 0, time: 0 });
  });

  it("decodes a file to its length and level", async () => {
    const decoded = await player.decode(encodeWav(sine(440, 1, 0.5)));
    expect(decoded.duration).toBeCloseTo(1, 2);
    expect(Math.max(...decoded.getChannelData(0))).toBeCloseTo(0.5, 1);
  });

  it("holds its position while paused and continues from there", async () => {
    player.setBuffer(buffer(sine(440, 60)));
    await player.seek(20);
    expect(player.time).toBe(20);
    await player.toggle();
    await vi.waitFor(() => expect(player.time).toBeGreaterThan(20.1), 10_000);
    await player.toggle();
    const at = player.time;
    expect(at).toBeGreaterThan(20.1);
    await new Promise((r) => setTimeout(r, 200));
    expect(player.time).toBe(at);
  });

  it.each([
    [-5, 0],
    [99, 60],
  ])("clamps a seek to %s s to the song", async (to, expected) => {
    player.setBuffer(buffer(sine(440, 60)));
    await player.seek(to);
    expect(player.time).toBe(expected);
  });

  it("keeps playing across a seek", async () => {
    player.setBuffer(buffer(sine(440, 60)));
    await player.play();
    await player.seek(30);
    expect(player.playing).toBe(true);
    await vi.waitFor(() => expect(player.time).toBeGreaterThan(30), 10_000);
    expect(player.time).toBeLessThan(45);
  });

  it("reports the end once, and play then starts over", async () => {
    const ended = vi.fn();
    player.onEnded = ended;
    player.setBuffer(buffer(sine(440, 10)));
    await player.seek(9.8);
    await player.play();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce(), 10_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(ended).toHaveBeenCalledOnce();
    expect(player).toMatchObject({ playing: false, time: player.duration });
    await player.toggle();
    expect(player.playing).toBe(true);
    expect(player.time).toBeLessThan(5);
  });
});

describe("analyzeInWorker", () => {
  it.each([
    ["mono", 1],
    ["stereo", 2],
  ])("matches the analysis run directly (%s), reporting progress up to the end", async (_kind, channels) => {
    const left = melody(4).audio;
    const right = pad(4);
    const progress: number[] = [];
    const inWorker = await analyzeInWorker(channels === 2 ? buffer(left, right) : buffer(left), (f) => progress.push(f));
    expect(inWorker).toEqual(analyzeTrack(left, channels === 2 ? right : null, SR));
    expect(progress.length).toBeGreaterThan(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });
});

describe("analysis cache", () => {
  const analysis = analyzeTrack(pad(2), null, SR);
  const clear = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase("music-shader");
      req.onsuccess = (): void => resolve();
      req.onerror = (): void => reject(req.error!);
    });
  beforeEach(clear);
  afterEach(() => vi.restoreAllMocks());

  it("returns what was saved under the same key, and null for another", async () => {
    await saveCachedAnalysis(cacheKey("a.mp3", 1), analysis);
    expect(await loadCachedAnalysis(cacheKey("a.mp3", 1))).toEqual(analysis);
    expect(await loadCachedAnalysis(cacheKey("a.mp3", 2))).toBeNull();
  });

  it("keeps the newest 24 songs and prunes analyses from older versions", async () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1000);
    await saveCachedAnalysis(`v${ANALYSIS_VERSION - 1}:1:old.mp3`, analysis);
    for (let i = 0; i < 25; i++) {
      now.mockReturnValue(2000 + i);
      await saveCachedAnalysis(cacheKey(`${i}.mp3`, 1), analysis);
    }
    const kept = async (key: string): Promise<boolean> => (await loadCachedAnalysis(key)) !== null;
    expect(await kept(`v${ANALYSIS_VERSION - 1}:1:old.mp3`)).toBe(false);
    expect(await kept(cacheKey("0.mp3", 1))).toBe(false);
    expect(await kept(cacheKey("1.mp3", 1))).toBe(true);
    expect(await kept(cacheKey("24.mp3", 1))).toBe(true);
  });

  it("treats blocked storage as a miss instead of failing the load", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    await expect(saveCachedAnalysis("k", analysis)).resolves.toBeUndefined();
    await expect(loadCachedAnalysis("k")).resolves.toBeNull();
    expect(warn.mock.calls.map(([m]) => m)).toEqual([expect.stringContaining("cache write failed"), expect.stringContaining("cache read failed")]);
  });
});

describe("LiveInput", () => {
  let ctx: AudioContext;
  beforeEach(() => (ctx = new AudioContext()));
  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  /** A shared tab: a tone (or nothing) plus the video Chrome insists on. */
  function sharedTab(withAudio: boolean): { stream: MediaStream; tone: OscillatorNode } {
    const tone = ctx.createOscillator();
    const out = ctx.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    const canvas = document.createElement("canvas");
    canvas.getContext("2d");
    const tracks = [...canvas.captureStream().getTracks(), ...(withAudio ? out.stream.getTracks() : [])];
    const stream = new MediaStream(tracks);
    vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockResolvedValue(stream);
    return { stream, tone };
  }

  it("analyses shared tab audio, keeping the clock running, until it's stopped", async () => {
    const { stream } = sharedTab(true);
    const live = await LiveInput.start(ctx, "tab");
    await vi.waitFor(() => expect(live.analyzer.time).toBeGreaterThan(0.5), 10_000);
    expect(live.time).toBeGreaterThanOrEqual(live.analyzer.time);
    live.stop();
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
    const { time } = live.analyzer;
    await new Promise((r) => setTimeout(r, 400));
    expect(live.analyzer.time).toBe(time);
  });

  it("refuses a share without audio and ends it", async () => {
    const { stream } = sharedTab(false);
    await expect(LiveInput.start(ctx, "tab")).rejects.toThrow("No audio was shared");
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
  });

  it("tells the app when the share ends, and can start again on the same context", async () => {
    const first = await LiveInput.start(ctx, "mic");
    first.stop();
    const { stream } = sharedTab(true);
    const live = await LiveInput.start(ctx, "tab");
    const ended = vi.fn();
    live.onEnded = ended;
    stream.getAudioTracks()[0].dispatchEvent(new Event("ended"));
    expect(ended).toHaveBeenCalledOnce();
    live.stop();
  });

  it("reports a stall, ticks on through silence, and recovers", async () => {
    sharedTab(true);
    const live = await LiveInput.start(ctx, "tab");
    const stalls: boolean[] = [];
    live.onStall = (s): void => void stalls.push(s);
    await vi.waitFor(() => expect(live.analyzer.time).toBeGreaterThan(0), 10_000);
    const resume = vi.spyOn(ctx, "resume").mockRejectedValue(new DOMException("another app has audio", "NotAllowedError"));
    await ctx.suspend();
    await vi.waitFor(() => expect(stalls.at(-1)).toBe(true), 10_000);
    const { time } = live.analyzer;
    await vi.waitFor(() => expect(live.analyzer.time).toBeGreaterThan(time + 0.3), 10_000);
    expect(resume).toHaveBeenCalled();
    resume.mockRestore();
    await vi.waitFor(() => expect(stalls.at(-1)).toBe(false), 10_000);
    live.stop();
  });
});
