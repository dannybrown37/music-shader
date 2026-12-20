import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cacheKey, loadCachedAnalysis } from "./audio/cache.ts";
import { SCENES } from "./render/scenes/index.ts";
import { defaultSettings } from "./settings.ts";
import { encodeShare } from "./share.ts";
import { closePages, dropFiles, imageFile, meanColor, openApp, openPage, press, row, songFile, untilReady, untilStatus } from "./test-browser.ts";
import type { Page } from "./test-browser.ts";
import { SONG_NAME, TRACK } from "./test-song.ts";

const LOADED = /^Test Song: \d+ BPM, \d+ kicks, \d+ snares, \d+ hats, /;

let page: Page;
beforeEach(() => localStorage.clear());
afterEach(closePages);

const viewSize = (): [number, number] => [page.el<HTMLCanvasElement>("view").width, page.el<HTMLCanvasElement>("view").height];

describe("tool modes", () => {
  it.each([
    ["a frame at w × h", `still&${TRACK}&t=10&w=320&h=180&warm=0.1&scene=tunnel`, [320, 180]],
    ["the poster", `still&${TRACK}&poster&w=200&h=200`, [200, 200]],
    ["a contact sheet of 5 frames, 4 to a row", "still&t=1&w=100&h=60&warm=0&sheet=5", [400, 120]],
  ])("?still renders %s", async (_what, query, size) => {
    page = await openPage(query);
    await untilReady(page);
    expect(viewSize()).toEqual(size);
    expect(Math.max(...meanColor(page.el<HTMLCanvasElement>("view")))).toBeGreaterThan(2);
  });

  it("?still&set= overrides the preset's look, skipping a malformed pair", async () => {
    const redMinusBlue = async (palette: string): Promise<number> => {
      page = await openPage(`still&t=1&w=160&h=90&warm=0.1&scene=tunnel&set=paletteCycle=false,bad,palette=${palette}`);
      await untilReady(page);
      const [r, , b] = meanColor(page.el<HTMLCanvasElement>("view"));
      page.close();
      return r - b;
    };
    expect(await redMinusBlue("Gold")).toBeGreaterThan(0);
    expect(await redMinusBlue("Ice")).toBeLessThan(0);
  });

  it("?still&export encodes a playable MP4 of the asked length", async () => {
    page = await openPage(`still&${TRACK}&t=9&export=0.5&w=320&h=180&fps=10`);
    await untilReady(page);
    const { __export } = page.win as unknown as { __export: string };
    const video = document.createElement("video");
    video.src = `data:video/mp4;base64,${__export}`;
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = reject;
    });
    expect([video.videoWidth, video.videoHeight]).toEqual([320, 180]);
    expect(video.duration).toBeCloseTo(0.5, 1);
  });

  it("?still&export without a track fails instead of hanging", async () => {
    page = await openPage("still&export=1");
    await expect.poll(() => page.doc.title, { timeout: 30_000 }).toBe("error");
  });
});

describe("opening the app", () => {
  it("welcomes the visitor and lists the library", async () => {
    page = await openApp();
    expect(page.el("dock").hidden).toBe(true);
    expect([...page.el<HTMLSelectElement>("library").options].map((o) => o.value)).toEqual(["", SONG_NAME]);
  });

  it("loads a track picked from the library and swaps the welcome screen for the dock", async () => {
    page = await openApp();
    const library = page.el<HTMLSelectElement>("library");
    library.value = SONG_NAME;
    library.dispatchEvent(new page.win.Event("change"));
    await untilStatus(page, LOADED);
    expect(page.el("welcome").hidden).toBe(true);
    expect(page.el("dock").hidden).toBe(false);
    expect(page.el("track-name").textContent).toBe("Test Song");
    await expect.poll(() => page.el("duration").textContent).toBe("0:32");
  });

  it.each([
    ["a track that won't decode", "track=nope.mp3", /EncodingError|Unable to decode/],
    ["a handoff nobody opened", "handoff", /Open this from Master Kit/],
    ["a video that isn't one", "video=/favicon.svg", /EncodingError|Unable to decode/],
  ])("reports %s as an error", async (_what, query, message) => {
    page = await openApp(query);
    await untilStatus(page, message);
    expect(page.el("status").classList.contains("error")).toBe(true);
  });

  it("applies a shared look from the link, then removes it from the address", async () => {
    const shared = { ...defaultSettings(), scene: "orb", palette: "Gold" };
    page = await openApp("hud", `#${encodeShare(shared)}`);
    await untilStatus(page, "Loaded a shared look");
    await expect.poll(() => page.el("scene-name").textContent).toBe("Orb");
    expect(page.win.location.hash).toBe("");
    expect(page.el("hud").style.display).toBe("block");
  });

  it("starts in the scene named in the address", async () => {
    page = await openApp("scene=terrain");
    await expect.poll(() => page.el("scene-name").textContent).toBe("Terrain");
  });
});

it("won't export before a song is loaded", async () => {
  page = await openApp();
  press(page.doc, "Render video…");
  expect(page.status()).toBe("Load a track first");
});

describe("with a song loaded", () => {
  beforeEach(async () => {
    page = await openApp(TRACK);
    await untilStatus(page, LOADED);
  });

  it("plays, seeks and pauses from the keyboard and the seek bar", async () => {
    page.key(" ");
    await expect.poll(() => page.el("play").getAttribute("aria-label")).toBe("Pause");
    await expect.poll(() => Number(page.el<HTMLInputElement>("seek").value)).toBeGreaterThan(0);
    page.key(" ");
    await expect.poll(() => page.el("play").getAttribute("aria-label")).toBe("Play");

    const seek = page.el<HTMLInputElement>("seek");
    seek.value = "0.5";
    seek.dispatchEvent(new page.win.Event("input"));
    seek.dispatchEvent(new page.win.Event("change"));
    await expect.poll(() => page.el("time").textContent).toBe("0:16");
    page.key("ArrowRight");
    await expect.poll(() => page.el("time").textContent).toBe("0:21");
    page.key("ArrowLeft", { shiftKey: true });
    await expect.poll(() => page.el("time").textContent).toBe("0:00");
  });

  it("maps the look keys: scene, palette, surprise, meters and hiding the controls", async () => {
    page.key("4");
    await expect.poll(() => page.el("scene-name").textContent).toBe(SCENES[3].name);
    page.key("p");
    expect(page.status()).toMatch(/^Palette: /);
    const before = page.status();
    page.key("P");
    expect(page.status()).not.toBe(before);
    page.key("r");
    expect(page.status()).toMatch(/^Surprise: .+ palette/);
    page.key("d");
    expect(page.el("hud").style.display).toBe("block");
    page.key("D");
    expect(page.el("hud").style.display).toBe("none");
    page.key("h");
    expect(page.doc.body.classList.contains("ui-hidden")).toBe(true);
  });

  it("ignores shortcuts typed into a text field", () => {
    const input = page.doc.createElement("input");
    page.doc.body.append(input);
    const before = page.status();
    input.dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "p", bubbles: true }));
    expect(page.status()).toBe(before);
  });

  it("cycles the tempo correction and remembers it", async () => {
    const bpm = (): number => Number(/(\d+) BPM/.exec(page.status())?.[1]);
    const detected = bpm();
    page.key("t");
    expect(page.status()).toMatch(/^Tempo doubled/);
    expect(Math.abs(bpm() - 2 * detected)).toBeLessThanOrEqual(1);
    await expect.poll(() => loadCachedAnalysis(cacheKey(SONG_NAME, songFile().size))).not.toBeNull();
    page.close();
    page = await openApp(TRACK);
    await untilStatus(page, LOADED);
    expect(Math.abs(bpm() - 2 * detected)).toBeLessThanOrEqual(1);
    expect(page.status()).toContain("analysis from cache");
  });

  it("adds a cue at the playhead and deletes it again", async () => {
    const cues = (): unknown[] => Object.values(JSON.parse(localStorage.getItem("music-shader.shows") ?? "{}") as Record<string, unknown[]>).flat();
    page.key("k");
    expect(page.status()).toMatch(/^Cue at \d+\.\d s: Nebula/);
    expect(cues()).toHaveLength(1);
    page.key("Delete");
    expect(cues()).toHaveLength(0);
  });

  it("needs a video for the camera key", () => {
    page.key("v");
    expect(page.status()).toBe("Load a video file first");
    page.key("V", { shiftKey: true });
    expect(page.status()).toBe("Camera/shader changes back to automatic");
  });

  it("browses scenes: B opens a thumbnail of each, Escape closes, a click applies", async () => {
    page.key("b");
    const thumbs = [...page.doc.querySelectorAll<HTMLButtonElement>("#browser .thumb")];
    expect(thumbs.map((b) => b.textContent)).toEqual(SCENES.map((s) => s.name));
    await expect.poll(() => thumbs[0].querySelector("img")?.src, { timeout: 20_000 }).toMatch(/^data:image\/jpeg/);
    page.key("Escape");
    expect(page.el("browser").hidden).toBe(true);
    page.key("B");
    [...page.doc.querySelectorAll<HTMLButtonElement>("#browser .thumb")].find((b) => b.textContent === "Tunnel")!.click();
    expect(page.el("browser").hidden).toBe(true);
    await expect.poll(() => page.el("scene-name").textContent).toBe("Tunnel");
  });

  it("takes dropped art and lyrics, and shows the drop hint only while dragging", async () => {
    page.win.dispatchEvent(new page.win.DragEvent("dragenter", { cancelable: true }));
    expect(page.el("drop").hidden).toBe(false);
    page.win.dispatchEvent(new page.win.DragEvent("dragleave"));
    expect(page.el("drop").hidden).toBe(true);

    dropFiles(page.win, [await imageFile("#f00")]);
    await untilStatus(page, "Cover art: cover.png");
    dropFiles(page.win, [new File(["[00:01.00]one\n[00:02.00]two"], "words.lrc")]);
    await untilStatus(page, "2 lyric lines from words.lrc");
    dropFiles(page.win, [new File(["not music"], "notes.txt")]);
    await untilStatus(page, /EncodingError|Unable to decode/);
    const before = page.status();
    dropFiles(page.win, []);
    expect(page.status()).toBe(before);
  });

  /** Files the page downloads, by name. */
  function captureDownloads(): string[] {
    (page.win as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker = undefined;
    const names: string[] = [];
    page.win.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement): void {
      names.push(this.download);
    };
    return names;
  }

  const setNumber = (label: string, value: string): void => {
    const input = row(page.doc, label).querySelector("input")!;
    input.value = value;
    input.dispatchEvent(new page.win.Event("input"));
  };

  it("renders a range of the song to a video, and a second click cancels", async () => {
    const names = captureDownloads();
    const resolution = row(page.doc, "Resolution").querySelector("select")!;
    resolution.value = "720p";
    resolution.dispatchEvent(new page.win.Event("change"));
    setNumber("Start (s)", "9");
    setNumber("End (s, 0 = song end)", "9.1");
    press(page.doc, "Render video…");
    await untilStatus(page, /^Rendering \d+%, about \d+:\d\d left/);
    expect(viewSize()).toEqual([1280, 720]);
    await untilStatus(page, "Export finished");
    expect(names).toEqual(["Test Song 720p.mp4"]);

    setNumber("End (s, 0 = song end)", "20");
    press(page.doc, "Render video…");
    await untilStatus(page, /^Rendering/);
    press(page.doc, "Render video…");
    await untilStatus(page, "Export cancelled");
    expect(names).toHaveLength(1);
  });

  it("records the canvas to a file, C to start and stop", async () => {
    const names = captureDownloads();
    page.key("c");
    await untilStatus(page, "● Recording…");
    await new Promise((r) => setTimeout(r, 1500));
    page.key("c");
    await untilStatus(page, /^Saved Test Song live\.(mp4|webm) \(\d+ s\)/);
    expect(names).toEqual([expect.stringMatching(/^Test Song live\.(mp4|webm)$/)]);
  });
});
