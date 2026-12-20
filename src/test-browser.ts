import { expect, vi } from "vitest";
import pageHtml from "../index.html?raw";
import "./style.css";
import { exportVideo } from "./export/video.ts";
import { encodeWav, SONG_NAME, testSong } from "./test-song.ts";

/** Helpers for tests that run in a real (headless) Chrome: the whole page in an iframe, or its markup for one module. */

const LOAD = { timeout: 60_000, interval: 50 };

export interface Page {
  win: Window & typeof globalThis;
  doc: Document;
  /** The element with this id; fails the test if it's missing. */
  el: <T extends HTMLElement = HTMLElement>(id: string) => T;
  status: () => string;
  /** Everything the page has sent to console.error. */
  errors: string[];
  key: (key: string, init?: KeyboardEventInit) => void;
  close: () => void;
}

const frames = new Set<HTMLIFrameElement>();

/** For afterEach: also closes a page that failed while it was opening. */
export function closePages(): void {
  for (const frame of frames) frame.remove();
  frames.clear();
}

/** Loads index.html exactly as a visitor would, at a size software WebGL can draw quickly. */
export async function openPage(query = "", hash = ""): Promise<Page> {
  const frame = document.createElement("iframe");
  frame.width = "480";
  frame.height = "270";
  frame.allow = "microphone; display-capture; autoplay; clipboard-write";
  frame.src = `/index.html?${query}${hash}`;
  document.body.append(frame);
  frames.add(frame);
  await new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  const win = frame.contentWindow as Page["win"];
  const doc = win.document;
  // Vitest rewrites import() to go through this global, which only its own page has.
  Object.assign(win, { __vitest_browser_runner__: (window as unknown as Record<string, unknown>).__vitest_browser_runner__ });
  const errors: string[] = [];
  win.console.error = (...args: unknown[]): void => void errors.push(args.map(String).join(" "));
  const page: Page = {
    errors,
    win,
    doc,
    el: <T extends HTMLElement>(id: string): T => {
      const el = doc.getElementById(id);
      if (!el) throw new Error(`#${id} missing`);
      return el as T;
    },
    status: () => doc.getElementById("status")?.textContent ?? "",
    key: (key, init = {}) => {
      win.dispatchEvent(new win.KeyboardEvent("keydown", { key, code: key === " " ? "Space" : key, bubbles: true, cancelable: true, ...init }));
    },
    close: () => frame.remove(),
  };
  return page;
}

/** Waits for the interactive page: once it's wired it shows the welcome screen, or the dock if a song has already loaded. */
export async function openApp(query = "", hash = ""): Promise<Page> {
  const page = await openPage(query, hash);
  await expect.poll(() => !page.el("welcome").hidden || !page.el("dock").hidden, LOAD).toBe(true);
  return page;
}

export async function untilReady(page: Page): Promise<void> {
  await expect.poll(() => page.doc.title, LOAD).toMatch(/^(ready|error)$/);
  expect(page.errors).toEqual([]);
  expect(page.doc.title).toBe("ready");
}

export async function untilStatus(page: Page, text: string | RegExp): Promise<void> {
  await expect.poll(() => page.status(), LOAD).toMatch(text);
}

/** Puts index.html's markup (not its scripts) in this document, for tests that construct one module. */
export function mountMarkup(): void {
  const parsed = new DOMParser().parseFromString(pageHtml, "text/html");
  for (const script of parsed.querySelectorAll("script")) script.remove();
  document.body.replaceChildren(...parsed.body.childNodes);
}

export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
}

export function songFile(partSeconds = 8): File {
  return new File([encodeWav(testSong(partSeconds))], SONG_NAME, { type: "audio/wav" });
}

/** Camera footage: an MP4 of flat colour (by time) with the given audio, made by the app's own exporter. */
export async function videoFile(color: (t: number) => string, audio: AudioBuffer): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext("2d")!;
  const bytes = await exportVideo({
    canvas,
    audio,
    width: 320,
    height: 180,
    fps: 10,
    start: 0,
    end: audio.duration,
    quality: "high",
    fileName: "clip.mp4",
    mode: "buffer",
    renderFrame: (t) => {
      ctx.fillStyle = color(t);
      ctx.fillRect(0, 0, 320, 180);
    },
    onProgress: () => {},
    signal: new AbortController().signal,
  });
  return new File([bytes!], "clip.mp4", { type: "video/mp4" });
}

export async function imageFile(color: string): Promise<File> {
  const canvas = new OffscreenCanvas(64, 64);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 64, 64);
  return new File([await canvas.convertToBlob()], "cover.png", { type: "image/png" });
}

/** Mean red, green and blue (0..255) of an image source, or of just the middle `crop` of each side. */
export function meanColor(source: CanvasImageSource & { width: number; height: number }, crop = 1): [number, number, number] {
  const ctx = new OffscreenCanvas(source.width, source.height).getContext("2d")!;
  ctx.drawImage(source, 0, 0);
  const [w, h] = [Math.ceil(source.width * crop), Math.ceil(source.height * crop)];
  const { data } = ctx.getImageData(Math.floor((source.width - w) / 2), Math.floor((source.height - h) / 2), w, h);
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  return sum.map((s) => s / (data.length / 4)) as [number, number, number];
}

/** Records this document's downloads instead of saving them; undone by vi.restoreAllMocks(). */
export function captureDownloads(): { name: string; blob: Promise<Blob> }[] {
  const downloads: { name: string; blob: Promise<Blob> }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: fetch(this.href).then((r) => r.blob()) });
  });
  return downloads;
}

/** Drops files on the page the way the OS does. */
export function dropFiles(win: Window & typeof globalThis, files: File[]): void {
  const dataTransfer = new win.DataTransfer();
  for (const f of files) dataTransfer.items.add(f);
  win.dispatchEvent(new win.DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
}

/** The lil-gui row with this label. */
export function row(root: ParentNode, label: string): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>(".lil-controller")].find((c) => c.querySelector(".lil-name")?.textContent === label || c.querySelector("button")?.textContent === label);
  if (!found) throw new Error(`no panel control named “${label}”`);
  return found;
}

export function press(root: ParentNode, label: string): void {
  row(root, label).querySelector("button")!.click();
}
