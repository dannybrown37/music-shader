import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./app.ts";
import { saveCurrent } from "./presets.ts";
import { PALETTES } from "./render/palettes.ts";
import { SCENES } from "./render/scenes/index.ts";
import { defaultSettings, type Settings } from "./settings.ts";
import { byId, imageFile, meanColor, mountMarkup, songFile, videoFile } from "./test-browser.ts";
import { SONG_BPM } from "./test-song.ts";

const FPS = 30;
const SIZE: [number, number] = [160, 90];

let app: App;
let status: { message: string; error: boolean };

beforeAll(async () => {
  localStorage.clear();
  mountMarkup();
  app = new App(byId("view"), byId("hud"));
  await app.loadFile(songFile());
});

beforeEach(() => {
  status = { message: "", error: false };
  app.onStatus = (message, error = false): void => void (status = { message, error });
  app.settings = { ...defaultSettings(), overlay: { ...app.settings.overlay, outro: 0 } };
  app.useShow = true;
  app.setShow([]);
  app.setLyrics("");
  app.applyScene();
});

afterEach(() => app.stopLive());

const still = (t: number): [number, number, number] => {
  app.renderStill(t, ...SIZE, 0.1, FPS);
  return meanColor(app.renderer.canvas);
};

async function decodePng(blob: Blob): Promise<ImageBitmap> {
  expect(blob.type).toBe("image/png");
  return createImageBitmap(blob);
}

describe("a loaded song", () => {
  it("is titled from its file name and analysed", () => {
    expect(app.settings.overlay).toMatchObject({ title: "Test Song", subtitle: "2024 · edm" });
    const { tempo, duration, events } = app.analysis!;
    expect(Math.abs(tempo - SONG_BPM)).toBeLessThan(2);
    expect(duration).toBeCloseTo(32, 0);
    expect(events.kick.times.length).toBeGreaterThan(20);
    expect(events.section.times.length).toBeGreaterThan(0);
  });

  it("draws the same frame for the same time, and a different one later", () => {
    const at = (t: number): string => app.renderThumbnail(app.settings, t, ...SIZE);
    const first = at(10);
    expect(at(20)).not.toBe(first);
    expect(at(10)).toBe(first);
  });

  it.each(["nebula", "mosaic", "portrait"])("draws %s as a picture, not a black frame", (scene) => {
    app.settings.scene = scene;
    app.applyScene();
    expect(Math.max(...still(20))).toBeGreaterThan(2);
  });

  it.each([
    [2, "doubled"],
    [0.5, "halved"],
    [1, "as detected"],
  ] as const)("a ×%s tempo correction scales the BPM and the beats", (factor, label) => {
    app.setTempoFactor(1);
    const { tempo, events } = app.analysis!;
    app.setTempoFactor(factor);
    expect(app.analysis!.tempo).toBeCloseTo(tempo * factor, 5);
    expect(Math.abs(app.analysis!.events.beat.times.length - events.beat.times.length * factor)).toBeLessThanOrEqual(2);
    expect(status.message).toContain(`Tempo ${label}`);
    app.setTempoFactor(1);
  });

  it("previews the playhead once the song has been seeked, else a moment partway in", async () => {
    await app.player.seek(0);
    expect(app.previewTime()).toBeCloseTo(0.4 * app.player.duration, 5);
    await app.player.seek(21);
    expect(app.previewTime()).toBe(21);
    await app.player.seek(0);
  });
});

describe("scene changes", () => {
  it("follows the show's cues, and the panel's scene when the show is off", () => {
    app.setShow([
      { t: 4, scene: "tunnel", palette: "Gold", cut: true },
      { t: 12, scene: "orb", palette: null, cut: false },
    ]);
    const sceneAt = (t: number): string => (app.renderStill(t, ...SIZE, 0, FPS), app.activeScene);
    expect([1, 5, 12, 16].map(sceneAt)).toEqual(["nebula", "tunnel", "orb", "orb"]);
    app.useShow = false;
    expect(sceneAt(5)).toBe("nebula");
  });

  it("Auto VJ plays the scenes its own cue list promises", () => {
    app.settings.autoScenes = true;
    app.settings.autoSceneSeconds = 4;
    const cues = app.autoVjCues();
    expect(cues.length).toBeGreaterThan(0);
    for (const [i, cue] of cues.entries()) {
      const until = cues[i + 1]?.t ?? app.player.duration;
      app.renderStill((cue.t + until) / 2, ...SIZE, 0, FPS);
      expect(app.activeScene).toBe(cue.scene);
    }
  });

  it("ends on the Portrait when an outro is set", () => {
    app.settings.overlay.outro = 8;
    app.renderStill(10, ...SIZE, 0, FPS);
    expect(app.activeScene).toBe("nebula");
    app.renderStill(app.player.duration - 1, ...SIZE, 0, FPS);
    expect(app.activeScene).toBe("portrait");
  });

  it("keeps the old shaders when a reloaded scene doesn't compile", () => {
    const scene = SCENES[0];
    const good = scene.source;
    const before = app.renderThumbnail(app.settings, 10, ...SIZE);
    try {
      scene.source = "void main() { nonsense }";
      app.reloadScenes();
      expect(status).toEqual({ message: expect.stringContaining('scene "nebula"'), error: true });
    } finally {
      scene.source = good;
    }
    expect(app.renderThumbnail(app.settings, 10, ...SIZE)).toBe(before);
    window.dispatchEvent(new CustomEvent("music-shader:scenes-updated"));
    expect(status).toEqual({ message: "Shaders reloaded", error: false });
  });
});

describe("a shader the graphics card rejects", () => {
  const broken = SCENES.find((s) => s.id === "orb")!;
  const good = broken.source;
  const visit = (): App => new App(document.createElement("canvas"), document.createElement("canvas"));

  beforeEach(() => {
    localStorage.clear();
    broken.source = "void main() { nonsense }";
  });
  afterEach(() => {
    broken.source = good;
    localStorage.clear();
  });

  it.each<[string, Partial<Settings>]>([
    ["picking its scene", { scene: "orb" }],
    ["turning on Auto VJ", { autoScenes: true }],
  ])("is reported on %s, not mid-song", (_when, change) => {
    const next = visit();
    Object.assign(next.settings, change);
    expect(() => next.applyScene()).toThrow('scene "orb"');
    expect(next.activeScene).toBe("nebula");
  });

  it("shows an error on the first frame, and another scene still works", async () => {
    saveCurrent({ ...defaultSettings(), scene: "orb" });
    const next = visit();
    const messages: string[] = [];
    next.onStatus = (message): void => void messages.push(message);
    next.animateIdle = true;
    const draw = vi.spyOn(next.renderer, "render");
    next.start();
    try {
      await vi.waitFor(() => expect(messages).toEqual([expect.stringContaining('scene "orb"')]), 5000);
      next.settings.scene = "nebula";
      next.applyScene();
      await vi.waitFor(() => expect(draw.mock.results.some((r) => r.type === "return")).toBe(true), 5000);
      expect(messages).toHaveLength(1);
    } finally {
      next.exporting = true;
    }
  });
});

describe("overlays", () => {
  it("draws the lyric line that's due, and nothing when lyrics are off", () => {
    const frame = (t: number): string => app.renderThumbnail(app.settings, t, 320, 180);
    app.settings.overlay.showLyrics = true;
    const [early, due] = [frame(5), frame(10)];
    expect(app.setLyrics("[00:08.00]hello there")).toBe(1);
    expect(frame(5)).toBe(early);
    expect(frame(10)).not.toBe(due);
    app.settings.overlay.showLyrics = false;
    expect(frame(10)).toBe(due);
  });

  it("turns cover art on as a badge and draws it", async () => {
    app.settings.overlay.artMode = "off";
    app.settings.palette = "Mono";
    app.settings.paletteCycle = false;
    const greenness = (): number => {
      app.renderStill(10, ...SIZE, 0.1, FPS);
      const [r, g, b] = meanColor(app.renderer.canvas, 0.1);
      return g - Math.max(r, b);
    };
    const plain = greenness();
    await app.setArt(await imageFile("#0f0"));
    expect(app.settings.overlay.artMode).toBe("badge");
    expect(greenness()).toBeGreaterThan(plain + 50);
  });

  it("describes the song for the poster", () => {
    const info = app.posterInfo();
    expect(info).toMatchObject({ title: "Test Song", subtitle: "2024 · edm" });
    expect(info.caption).toMatch(/^12\d BPM( · .+)? · 0:32$/);
    expect(info.cast.map((c) => c.color)).toEqual(app.castColors);
    expect(info.cast.length).toBeGreaterThan(0);
  });

  it("saves the poster and the YouTube thumbnail at their sizes, then restores the settings", async () => {
    const { settings } = app;
    settings.look.renderScale = 0.25;
    const { scene, look, overlay } = structuredClone(settings);
    const poster = await decodePng(await app.renderPoster(300, 300));
    expect([poster.width, poster.height]).toEqual([300, 300]);
    expect(Math.max(...meanColor(poster))).toBeGreaterThan(2);
    const thumb = await decodePng(await app.renderYouTubeThumbnail());
    expect([thumb.width, thumb.height]).toEqual([1280, 720]);
    expect(app.settings).toBe(settings);
    expect(app.settings).toMatchObject({ scene, look, overlay });
    expect(app.exporting).toBe(false);
  });
});

describe("live input", () => {
  it("listens to the microphone, then hands back to the song", async () => {
    await app.startLive("mic");
    expect(app.isLive).toBe(true);
    expect(app.trackName).toBe("Live: microphone");
    expect(app.castColors).toEqual([]);
    // Chrome's fake microphone beeps once a second.
    await vi.waitFor(() => {
      app.renderStill(app.features.time + 0.1, ...SIZE, 0, FPS);
      expect(app.features.scalars.loudness).toBeGreaterThan(0);
    }, 15_000);
    app.setTempoFactor(2);
    expect(status.message).toBe("Tempo correction works on loaded files, not live input");
    await expect(app.renderPoster(10, 10)).rejects.toThrow("Load a song first");

    await app.togglePlay();
    expect(app.isLive).toBe(false);
    expect(app.player.playing).toBe(true);
    await app.togglePlay();
    expect(app.player.playing).toBe(false);
  });

  it("feeds both the song and the microphone to a recording", async () => {
    const stream = app.recordingAudio();
    expect(stream.getAudioTracks()).toHaveLength(1);
    const ctx = app.player.ctx;
    const meter = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(meter);
    const peak = (): number => {
      const samples = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(samples);
      return Math.max(...samples.map(Math.abs));
    };
    await ctx.resume();
    expect(peak()).toBe(0);
    await app.startLive("mic");
    await vi.waitFor(() => expect(peak()).toBeGreaterThan(0.001), { timeout: 15_000, interval: 10 });
    app.stopLive();
    await app.player.seek(10);
    await app.player.play();
    await vi.waitFor(() => expect(peak()).toBeGreaterThan(0.01), { timeout: 15_000, interval: 10 });
    app.player.pause();
    expect(app.recordingAudio()).toBe(stream);
  });
});

describe("settings", () => {
  it("are saved shortly after the last change and restored by the next visit", async () => {
    app.settings.palette = PALETTES[3].name;
    app.settingsChanged();
    app.settings.scene = "orb";
    app.settingsChanged();
    await vi.waitFor(() => expect(localStorage.getItem("music-shader:current")).toContain("orb"), 5000);
    const next = new App(document.createElement("canvas"), document.createElement("canvas"));
    expect(next.settings).toMatchObject({ palette: PALETTES[3].name, scene: "orb" });
    expect(next.activeScene).toBe("orb");
    expect(next.autoVjCues()).toEqual([]);
    expect(next.posterInfo().cast).toEqual([]);
    await expect(next.renderYouTubeThumbnail()).rejects.toThrow("Load a song first");
    void next.player.ctx.close();
  });
});

describe("a video file", () => {
  let video: File;
  const camera = (mode: "camera" | "shader" | "auto"): void => {
    app.settings.footage = { ...app.settings.footage, mode, cameraMax: 1 };
  };

  beforeAll(async () => {
    video = await videoFile(() => "#f00", app.player.buffer!);
    await app.loadFile(video);
  });

  it("shows the decoded camera frame in camera mode and the scene in shader mode", async () => {
    expect(app.footage).toMatchObject({ width: 320, height: 180 });
    await app.prepareFootage(10);
    camera("camera");
    const [r, g, b] = still(10);
    expect(r).toBeGreaterThan(150);
    expect(Math.max(g, b)).toBeLessThan(60);
    expect(app.footageMix(10)).toBe(0);
    camera("shader");
    expect(app.footageMix(10)).toBe(1);
    expect(still(10)[0]).toBeLessThan(r / 2);
  });

  it("flips camera and shader at the playhead, remembers it, and resets to automatic", () => {
    camera("auto");
    const auto = app.footageCues();
    expect(auto.length).toBeGreaterThan(0);
    const t = 16;
    const before = app.footageMix(t + 4) < 0.5;
    app.toggleFootageAt(t);
    expect(app.footageCues()).not.toEqual(auto);
    expect(app.footageMix(t + 4) < 0.5).toBe(!before);
    expect(localStorage.getItem("music-shader.footage")).toContain(video.name);
    app.setFootageCues([]);
    expect(app.footageCues()).toEqual(auto);
  });

  it("rejects a soundtrack of another length and takes one that fits", async () => {
    await expect(app.loadVideoWithSoundtrack(video, songFile(1))).rejects.toThrow(/The soundtrack is 0:04\.0 but the video is 0:32/);
    const { footage } = app;
    await app.loadFile(songFile());
    expect(app.footage).toBe(footage);
    expect(status.message).toContain("with soundtrack Test Song");
  });

  it("is dropped when another song replaces it", async () => {
    await app.loadFile(songFile(1));
    expect(app.footage).toBeNull();
    expect(app.footageMix(1)).toBe(1);
    app.toggleFootageAt(1);
    expect(status).toEqual({ message: "Load a video file first", error: true });
  });
});
