import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app.ts";
import { loadUserPresets } from "../presets.ts";
import type { Cue } from "../render/show.ts";
import { SCENES } from "../render/scenes/index.ts";
import { decodeShare } from "../share.ts";
import { byId, imageFile, mountMarkup, press, row, songFile } from "../test-browser.ts";
import { SONG_NAME } from "../test-song.ts";
import { Panel } from "./panel.ts";
import type { PanelActions } from "./panel.ts";
import { Timeline } from "./timeline.ts";

const actions = { openFile: vi.fn(), browsePresets: vi.fn(), toggleRecording: vi.fn(), exportVideo: vi.fn<PanelActions["exportVideo"]>() };

let app: App;
let panel: Panel;
let timeline: Timeline;
let status: { message: string; error: boolean };
let root: HTMLElement;

const untilStatus = (text: string | RegExp): Promise<void> => vi.waitFor(() => expect(status.message).toMatch(text), 20_000);

function choose(label: string, value: string): void {
  const select = row(root, label).querySelector("select")!;
  select.value = value;
  if (select.selectedOptions[0]?.value !== value) select.selectedIndex = [...select.options].findIndex((o) => o.textContent === value);
  select.dispatchEvent(new Event("change"));
}

function type(label: string, value: string): void {
  const input = row(root, label).querySelector("input")!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
  input.dispatchEvent(new Event("blur"));
}

const tick = (label: string): void => row(root, label).querySelector<HTMLInputElement>("input[type=checkbox]")!.click();

/** Answers the next file dialog with `file`; null is a dialog closed without choosing. */
function answerFileDialog(file: File | null): void {
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementationOnce(function (this: HTMLInputElement) {
    const chosen = new DataTransfer();
    if (file) chosen.items.add(file);
    this.files = chosen.files;
    this.dispatchEvent(new Event("change"));
  });
}

function captureDownload(): () => Promise<{ name: string; blob: Blob }> {
  const downloads: { name: string; blob: Promise<Blob> }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: fetch(this.href).then((r) => r.blob()) });
  });
  return async () => {
    await vi.waitFor(() => expect(downloads).toHaveLength(1), 20_000);
    return { name: downloads[0].name, blob: await downloads[0].blob };
  };
}

beforeAll(async () => {
  localStorage.clear();
  mountMarkup();
  document.body.classList.add("advanced");
  app = new App(byId("view"), byId("hud"));
  app.renderer.resize(64, 36, 1);
  panel = new Panel(app, [SONG_NAME, "Missing.mp3"], actions);
  timeline = new Timeline(byId("timeline"), app);
  panel.attachTimeline(timeline);
  root = panel.gui.domElement;
  app.onStatus = (message, error = false): void => void (status = { message, error });
});

beforeEach(() => {
  status = { message: "", error: false };
});

afterEach(() => vi.restoreAllMocks());

describe("before a song is loaded", () => {
  it.each([
    ["Add cue here: current scene (K)", "Load a song to make a show"],
    ["Import show JSON…", "Load the song first, then import its show"],
    ["Clear lyrics", "Load the song first, then its lyrics"],
    ["Song poster (PNG)", "Saving the poster failed: Load a song first"],
  ])("“%s” explains what's missing", async (label, message) => {
    press(root, label);
    await untilStatus(message);
    expect(status.error).toBe(true);
  });

  it("reports a library track that won't load, then loads one that does", async () => {
    choose("Library", "Missing.mp3");
    await vi.waitFor(() => expect(status).toMatchObject({ error: true }), 20_000);
    choose("Library", SONG_NAME);
    await untilStatus(/^Test Song: \d+ BPM/);
    panel.setTrack(app.trackName);
    expect(row(root, "Library").querySelector(".lil-display")!.textContent).toBe(SONG_NAME);
  });
});

describe("settings controls", () => {
  it("hands the app-level buttons to the page", () => {
    press(root, "Open audio file… (O)");
    press(root, "Browse presets… (B)");
    press(root, "Record live, start / stop (C)");
    expect([actions.openFile, actions.browsePresets, actions.toggleRecording].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    choose("Resolution", "720p");
    choose("Frame rate", "30");
    type("Start (s)", "5");
    press(root, "Render video…");
    expect(actions.exportVideo).toHaveBeenCalledWith({ resolution: "720p", fps: 30, start: 5, end: 0, quality: "very high" });
  });

  it("swaps the parameter sliders when the scene changes, and writes them to the settings", () => {
    const tunnel = SCENES.find((s) => s.id === "tunnel")!;
    choose("Scene", tunnel.name);
    expect(app.activeScene).toBe("tunnel");
    const [param] = tunnel.params;
    type(param.label, String(param.max));
    expect(app.settings.sceneParams.tunnel[param.key]).toBeCloseTo(param.max, 5);
    expect(() => row(root, "Tunnel parameters")).toThrow();
    expect(root.textContent).toContain("Tunnel parameters");
  });

  it("clamps a typed value to its range", () => {
    type("Bloom", "99");
    expect(app.settings.look.bloom).toBe(3);
  });

  it("ticks Auto VJ scenes on and off", () => {
    tick("Orb");
    tick("Garden");
    expect(app.settings.autoVjScenes).toEqual(["orb", "garden"]);
    tick("Orb");
    expect(app.settings.autoVjScenes).toEqual(["garden"]);
    tick("Garden");
    tick("Auto VJ: next scene each section");
    expect(app.settings.autoScenes).toBe(true);
    tick("Auto VJ: next scene each section");
  });

  it("shows and hides the meters", () => {
    tick("Debug meters (D)");
    expect(byId("hud").style.display).toBe("block");
    tick("Debug meters (D)");
    expect(byId("hud").style.display).toBe("none");
  });

  it("corrects the tempo, and T moves the control along with it", () => {
    const { tempo } = app.analysis!;
    choose("Tempo (T)", "double ×2");
    expect(app.analysis!.tempo).toBeCloseTo(2 * tempo, 5);
    panel.cycleTempo();
    expect(app.tempoFactor).toBe(0.5);
    expect(row(root, "Tempo (T)").textContent).toContain("half ÷2");
    panel.cycleTempo();
    expect(app.tempoFactor).toBe(1);
  });
});

describe("presets", () => {
  it("saves the current look under its name, offers it starred, and loads it back", () => {
    app.settings.look.bloom = 2.5;
    type("Name", "  ");
    press(root, "Save current as preset");
    expect(loadUserPresets()).toEqual({});
    type("Name", "Mine");
    press(root, "Save current as preset");
    expect(status.message).toBe("Saved preset “Mine”");
    expect(panel.presetEntries().map(([name]) => name)).toEqual([...SCENES.map((s) => s.name), "★ Mine"]);

    choose("Load", "Orb");
    expect(app.settings).toMatchObject({ scene: "orb" });
    expect(app.settings.look.bloom).not.toBe(2.5);
    choose("Load", "★ Mine");
    expect(app.settings.look.bloom).toBe(2.5);
  });

  it("keeps the song's title when a preset is applied, and ignores an unknown one", () => {
    panel.applyPreset("Terrain");
    expect(app.settings.overlay.title).toBe("Test Song");
    const before = structuredClone(app.settings);
    panel.applyPreset("★ never saved");
    expect(app.settings).toEqual(before);
  });

  it("round-trips a preset through its JSON file", async () => {
    app.settings.look.exposure = 1.7;
    const download = captureDownload();
    press(root, "Download preset JSON");
    const { name, blob } = await download();
    expect(name).toBe("Mine.json");
    app.settings.look.exposure = 1;
    answerFileDialog(new File([blob], name));
    press(root, "Import preset JSON…");
    await untilStatus("Imported Mine.json");
    expect(app.settings.look.exposure).toBe(1.7);
  });

  it("reports a preset file that isn't JSON, and takes no choice for an answer", async () => {
    answerFileDialog(null);
    press(root, "Import preset JSON…");
    answerFileDialog(new File(["{"], "broken.json"));
    press(root, "Import preset JSON…");
    await untilStatus("Could not import broken.json");
    expect(status.error).toBe(true);
  });

  it("Surprise me stays within the sliders' ranges", () => {
    for (const roll of [0, 0.5, 0.999]) {
      vi.spyOn(Math, "random").mockReturnValue(roll);
      press(root, "Surprise me (R)");
      const scene = SCENES.find((s) => s.id === app.activeScene)!;
      for (const p of scene.params) {
        const v = app.settings.sceneParams[scene.id][p.key];
        expect(v).toBeGreaterThanOrEqual(p.min);
        expect(v).toBeLessThanOrEqual(p.max);
      }
    }
    expect(status.message).toMatch(/^Surprise: /);
  });

  it("copies a link that decodes to this look, or shows it when the clipboard is blocked", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await panel.copyShareLink();
    const link = new URL(write.mock.calls[0][0]);
    expect(decodeShare(link.hash)).toMatchObject({ scene: app.settings.scene, look: app.settings.look });
    write.mockRejectedValue(new DOMException("blocked", "NotAllowedError"));
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    await panel.copyShareLink();
    expect(prompt).toHaveBeenCalledWith(expect.any(String), link.href);
  });
});

describe("overlay files", () => {
  it("loads cover art from the dialog, and reports a file that isn't an image", async () => {
    app.settings.overlay.artMode = "off";
    answerFileDialog(await imageFile("#00f"));
    press(root, "Load cover art / logo…");
    await untilStatus("Cover art: cover.png");
    expect(row(root, "Cover art").textContent).toContain("badge");
    answerFileDialog(new File(["nope"], "nope.png", { type: "image/png" }));
    press(root, "Load cover art / logo…");
    await untilStatus("Could not load nope.png as an image");
  });

  it("loads timed lyrics, reports untimed ones, and clears them", async () => {
    answerFileDialog(new File(["[00:01.00]one"], "song.lrc"));
    press(root, "Load lyrics (.lrc)…");
    await untilStatus("1 lyric lines from song.lrc");
    expect(app.lyrics).toEqual([{ t: 1, text: "one" }]);
    answerFileDialog(new File(["just words"], "plain.txt"));
    press(root, "Load lyrics (.lrc)…");
    await untilStatus("plain.txt has no timed lines");
    press(root, "Clear lyrics");
    expect(status).toEqual({ message: "Lyrics cleared", error: false });
  });

  it("saves the poster as a PNG named after the song", async () => {
    const png = new Blob(["png"], { type: "image/png" });
    const render = vi.spyOn(app, "renderPoster").mockResolvedValue(png);
    const download = captureDownload();
    press(root, "Song poster (PNG)");
    const { name, blob } = await download();
    expect(name).toBe("Test Song poster.png");
    expect(await blob.text()).toBe("png");
    expect(render).toHaveBeenCalledWith(2160, 2160);
  });
});

describe("the show and its timeline", () => {
  const canvas = (): HTMLCanvasElement => byId("timeline");
  const cue = (t: number, scene: string, cut = true): Cue => ({ t, scene, palette: null, cut });

  function pointer(kind: "down" | "move" | "up", t: number, init: PointerEventInit = {}): void {
    const rect = canvas().getBoundingClientRect();
    const clientX = rect.left + (t / app.analysis!.duration) * rect.width;
    canvas().dispatchEvent(new PointerEvent(`pointer${kind}`, { clientX, clientY: rect.top + 20, pointerId: 1, ...init }));
  }

  beforeEach(async () => {
    // Synthetic pointers have no capture to take.
    vi.spyOn(HTMLElement.prototype, "setPointerCapture").mockImplementation(() => {});
    vi.spyOn(HTMLElement.prototype, "releasePointerCapture").mockImplementation(() => {});
    app.setShow([]);
    timeline.select(null);
    await vi.waitFor(() => expect(canvas().clientWidth).toBeGreaterThan(100));
  });

  it("adds a cue at the nearest bar and selects it for editing", async () => {
    choose("Scene", "Orb");
    await app.player.seek(10);
    press(root, "Add cue here: current scene (K)");
    const [added] = app.show;
    expect(added).toMatchObject({ scene: "orb", palette: null, cut: false });
    expect(Array.from(app.analysis!.events.downbeat.times)).toContain(added.t);
    expect(timeline.selectedCue).toEqual(added);

    choose("Selected cue: scene", "Tunnel");
    choose("Selected cue: arrives by", "cut");
    choose("Selected cue: palette", "Gold");
    expect(app.show).toEqual([{ t: added.t, scene: "tunnel", palette: "Gold", cut: true }]);
    press(root, "Delete selected cue (Del)");
    expect(app.show).toEqual([]);
    expect(timeline.selectedCue).toBeNull();
  });

  it("selects the block that's clicked and jumps there", () => {
    app.setShow([cue(5, "orb"), cue(20, "tunnel")]);
    pointer("down", 12);
    expect(timeline.selectedCue?.scene).toBe("orb");
    expect(app.player.time).toBeCloseTo(12, 0);
    pointer("down", 2);
    expect(timeline.selectedCue).toBeNull();
  });

  it("drags a cue's edge: to the nearest bar, or anywhere with Alt", () => {
    app.setShow([cue(5, "orb"), cue(20, "tunnel")]);
    pointer("move", 12);
    expect(canvas().style.cursor).toBe("pointer");
    pointer("down", 5);
    pointer("move", 14.1);
    expect(canvas().style.cursor).toBe("ew-resize");
    expect(app.show[0].t).toBe(5);
    pointer("up", 14.1);
    expect(Array.from(app.analysis!.events.downbeat.times)).toContain(app.show[0].t);
    expect(Math.abs(app.show[0].t - 14.1)).toBeLessThan(1);
    expect(timeline.selectedCue?.scene).toBe("orb");

    pointer("down", 20);
    pointer("move", 25.3, { altKey: true });
    pointer("up", 25.3);
    expect(app.show[1].t).toBeCloseTo(25.3, 1);
  });

  it("leaves a cue alone when its edge is only clicked", () => {
    app.setShow([cue(5, "orb")]);
    pointer("down", 5);
    pointer("up", 5);
    expect(app.show).toEqual([cue(5, "orb")]);
    expect(timeline.selectedCue?.t).toBe(5);
  });

  it("draws a block per cue in its scene's colour", async () => {
    app.setShow([cue(0, "nebula"), cue(16, "garden", false)]);
    const pixel = (t: number): number[] => {
      const { width, height } = canvas();
      return [...canvas().getContext("2d")!.getImageData(Math.round((t / app.analysis!.duration) * width), Math.round(height * 0.75), 1, 1).data];
    };
    await vi.waitFor(() => expect(pixel(14)).not.toEqual(pixel(30)));
    const [r, g, b] = pixel(14);
    expect(r).toBeGreaterThan(Math.max(g, b));
  });

  it("fills the show from Auto VJ and clears it, asking before either loses cues", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    press(root, "Start from Auto VJ's choices");
    const filled = app.show;
    expect(filled).toEqual(app.autoVjCues());
    expect(confirm).not.toHaveBeenCalled();
    app.setShow([cue(1, "orb")]);
    press(root, "Start from Auto VJ's choices");
    press(root, "Clear show");
    expect(app.show).toEqual([cue(1, "orb")]);
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockReturnValue(true);
    press(root, "Clear show");
    expect(app.show).toEqual([]);
  });

  it("round-trips a show through its JSON file, and reports a broken one", async () => {
    const cues = [cue(5, "orb"), cue(20, "tunnel", false)];
    app.setShow(cues);
    const download = captureDownload();
    press(root, "Download show JSON");
    const { name, blob } = await download();
    expect(name).toBe("Test Song show.json");
    app.setShow([]);
    answerFileDialog(new File([blob], name));
    press(root, "Import show JSON…");
    await untilStatus(`Imported 2 cues from ${name}`);
    expect(app.show).toEqual(cues);
    answerFileDialog(new File(["{"], "broken.json"));
    press(root, "Import show JSON…");
    await untilStatus("Could not import broken.json");
    expect(app.show).toEqual(cues);
  });

  it("hides while listening live, when there's no song position to show", async () => {
    expect(canvas().hidden).toBe(false);
    press(root, "Live: microphone / line-in");
    await untilStatus("Live: microphone.");
    await vi.waitFor(() => expect(canvas().hidden).toBe(true));
    panel.addCue();
    expect(status.message).toBe("Load a song to make a show");
    press(root, "Stop live input");
    expect(app.isLive).toBe(false);
    vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockRejectedValue(new Error("no tab"));
    press(root, "Live: tab or system audio");
    await untilStatus("Live input failed: no tab");
  });

  it("is remembered with the song", async () => {
    app.setShow([cue(5, "orb")]);
    await app.loadFile(songFile(1));
    expect(app.show).toEqual([]);
    await app.loadTrackByName(SONG_NAME);
    expect(app.show).toEqual([cue(5, "orb")]);
  });
});
