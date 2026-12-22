import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pageHtml from "../../index.html?raw";
import { vjScenes } from "../render/scenes/index.ts";
import { closePages, openApp, untilStatus } from "../test-browser.ts";
import type { Page } from "../test-browser.ts";
import { TRACK } from "../test-song.ts";


let page: Page;
beforeEach(() => localStorage.clear());
afterEach(closePages);

const dock = (action: string): HTMLButtonElement => page.doc.querySelector<HTMLButtonElement>(`#dock [data-action="${action}"]`)!;
const body = (): DOMTokenList => page.doc.body.classList;
const sceneName = (): string => page.el("scene-name").textContent;
const sheetButton = (label: string): HTMLButtonElement | undefined => [...page.el("settings").querySelectorAll("button")].find((b) => b.textContent === label);
const saved = (): Record<string, Record<string, unknown>> => JSON.parse(localStorage.getItem("music-shader:current") ?? "{}") as Record<string, Record<string, unknown>>;

function sheetInput(label: string): HTMLInputElement {
  const found = [...page.el("settings").querySelectorAll("label")].find((l) => l.firstChild?.textContent === label)!;
  return page.el<HTMLInputElement>(found.htmlFor);
}

describe("welcome screen", () => {
  const denyMic = (error: unknown): void => {
    page.win.navigator.mediaDevices.getUserMedia = (): Promise<MediaStream> => Promise.reject(error);
  };
  const source = (kind: string): HTMLButtonElement => page.doc.querySelector<HTMLButtonElement>(`#welcome [data-source="${kind}"]`)!;

  it.each([
    ["NotAllowedError", "Microphone blocked."],
    ["NotFoundError", "No microphone found on this device."],
    ["NotReadableError", "The microphone is busy in another app."],
    ["AbortError", "Live input failed: why"],
  ])("explains a %s from the microphone", async (name, message) => {
    page = await openApp();
    denyMic(new page.win.DOMException("why", name));
    source("mic").click();
    await untilStatus(page, message);
    expect(page.el("status").classList.contains("error")).toBe(true);
    expect(page.el("welcome").hidden).toBe(false);
  });

  it("can be read before the scripts have run, with buttons that wait for them", () => {
    const { body } = new DOMParser().parseFromString(pageHtml, "text/html");
    expect(body.querySelector<HTMLElement>("#welcome")!.hidden).toBe(false);
    const buttons = [...body.querySelectorAll<HTMLButtonElement>("#welcome [data-source]")];
    expect(buttons.map((b) => b.disabled)).toEqual([true, true, true]);
  });

  it("turns its buttons on once they work", async () => {
    page = await openApp();
    expect(["mic", "tab", "file"].map((k) => source(k).disabled)).toEqual([false, false, false]);
  });

  it("offers every source a desktop has, and opens the file dialog for a song", async () => {
    page = await openApp();
    expect(["mic", "tab", "file"].map((k) => source(k).hidden)).toEqual([false, false, false]);
    const click = vi.spyOn(page.el<HTMLInputElement>("file"), "click").mockImplementation(() => {});
    source("file").click();
    expect(click).toHaveBeenCalledOnce();
  });

  it("listens live: the dock shows it, and stopping returns to the welcome screen", async () => {
    page = await openApp();
    source("mic").click();
    await untilStatus(page, "Live: microphone.");
    expect(page.el("welcome").hidden).toBe(true);
    await expect.poll(() => page.el("play").getAttribute("aria-label")).toBe("Stop listening");
    expect(page.el("dock").classList.contains("live")).toBe(true);
    dock("settings").click();
    expect(sheetButton("● Listen")).toBeUndefined();
    sheetButton("■ Stop listening")!.click();
    await expect.poll(() => page.el("welcome").hidden).toBe(false);
    expect(page.el("dock").hidden).toBe(true);

    source("mic").click();
    await expect.poll(() => page.el("play").getAttribute("aria-label")).toBe("Stop listening");
    page.el("play").click();
    expect(page.status()).toBe("Stopped listening");
  });
});

describe("with a song", () => {
  beforeEach(async () => {
    page = await openApp(TRACK);
    await untilStatus(page, /^Test Song: /);
  });

  const stroke = (dx: number): void => {
    const view = page.el("view");
    view.dispatchEvent(new page.win.PointerEvent("pointerdown", { clientX: 200, clientY: 100 }));
    view.dispatchEvent(new page.win.PointerEvent("pointerup", { clientX: 200 + dx, clientY: 100 }));
  };

  it("steps scenes from the dock and by swiping, wrapping at the ends", async () => {
    const names = vjScenes().map((s) => s.name);
    await expect.poll(sceneName).toBe(names[0]);
    dock("next").click();
    await expect.poll(sceneName).toBe(names[1]);
    dock("prev").click();
    await expect.poll(sceneName).toBe(names[0]);
    dock("prev").click();
    await expect.poll(sceneName).toBe(names.at(-1));
    stroke(-120);
    await expect.poll(sceneName).toBe(names[0]);
    stroke(120);
    await expect.poll(sceneName).toBe(names.at(-1));
  });

  it("taps the picture to hide the controls and again to bring them back", () => {
    stroke(0);
    expect(body().contains("idle")).toBe(true);
    stroke(0);
    expect(body().contains("idle")).toBe(false);
    page.el("view").dispatchEvent(new page.win.PointerEvent("pointerdown", { clientX: 1, clientY: 1 }));
    page.el("view").dispatchEvent(new page.win.PointerEvent("pointercancel"));
    page.el("view").dispatchEvent(new page.win.PointerEvent("pointerup", { clientX: 1, clientY: 1 }));
    expect(body().contains("idle")).toBe(false);
  });

  it("fades the controls only while playing with no sheet open; the mouse brings them back", async () => {
    page.el("play").click();
    dock("settings").click();
    page.win.dispatchEvent(new page.win.PointerEvent("pointermove", { pointerType: "mouse" }));
    await new Promise((r) => setTimeout(r, 6000));
    expect(body().contains("idle")).toBe(false);
    page.key("Escape");
    expect(page.el("settings").hidden).toBe(true);
    await expect.poll(() => body().contains("idle")).toBe(true);
    page.win.dispatchEvent(new page.win.PointerEvent("pointermove", { pointerType: "mouse" }));
    expect(body().contains("idle")).toBe(false);
  });

  it("turns Auto VJ off once a scene is picked by hand", async () => {
    dock("auto").click();
    expect(page.status()).toMatch(/^Auto VJ on/);
    await expect.poll(() => dock("auto").getAttribute("aria-pressed")).toBe("true");
    dock("next").click();
    await expect.poll(() => dock("auto").getAttribute("aria-pressed")).toBe("false");
  });

  it("opens the scene browser and surprises from the dock", () => {
    dock("scenes").click();
    expect(page.el("browser").hidden).toBe(false);
    page.el("browser").querySelector<HTMLButtonElement>(".close")!.click();
    expect(page.el("browser").hidden).toBe(true);
    dock("surprise").click();
    expect(page.status()).toMatch(/^Surprise: /);
  });

  it("writes the settings sheet's controls to the saved settings", async () => {
    dock("settings").click();
    const chip = sheetButton("Gold")!;
    chip.click();
    expect([...page.el("settings").querySelectorAll(".chip.on")]).toEqual([chip]);
    for (const [label, value] of [["Sensitivity", "2"], ["Glow", "0.6"], ["Brightness", "1.5"], ["Motion speed", "0.75"], ["Trails", "0.49"]]) {
      const input = sheetInput(label);
      input.value = value;
      input.dispatchEvent(new page.win.Event("input"));
    }
    for (const label of ["New colours each section", "Battery saver", "Debug meters", "Auto VJ"]) sheetInput(label).click();
    await expect.poll(() => saved().palette).toBe("Gold");
    const s = saved();
    expect(s).toMatchObject({ paletteCycle: false, autoScenes: true, overlay: { showHud: true } });
    expect(s.look).toMatchObject({ renderScale: 0.5 });
    expect(s.look.bloom).toBeCloseTo(0.6, 1);
    expect(s.look.exposure).toBeCloseTo(1.5, 1);
    expect(s.look.feedback).toBeCloseTo(0.49, 1);
    expect(s.reactivity.sensitivity).toBeCloseTo(2, 1);
    expect(s.reactivity.motion).toBeCloseTo(0.75, 1);
    expect(page.el("hud").style.display).toBe("block");
    page.el("settings").click();
    expect(page.el("settings").hidden).toBe(true);
  });

  it("opens the advanced panel from the sheet; Done and Escape close it", () => {
    const openAdvanced = (): void => {
      dock("settings").click();
      sheetButton("Advanced controls…")!.click();
    };
    openAdvanced();
    expect(body().contains("advanced")).toBe(true);
    expect(page.el("advanced-close").hidden).toBe(false);
    page.el("advanced-close").click();
    expect(body().contains("advanced")).toBe(false);
    openAdvanced();
    page.key("Escape");
    expect(body().contains("advanced")).toBe(false);
    dock("settings").click();
    sheetButton("Hide controls")!.click();
    expect(body().contains("idle")).toBe(true);
  });
});
