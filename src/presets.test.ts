import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinPresets, loadCurrent, loadUserPresets, saveCurrent, saveUserPresets, sceneParamsFor } from "./presets.ts";
import { SCENES } from "./render/scenes/index.ts";
import { defaultSettings } from "./settings.ts";
import { stubLocalStorage } from "./test-storage.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("builtinPresets", () => {
  const presets = builtinPresets();

  it("has one preset per scene, named after it", () => {
    expect(Object.keys(presets).sort()).toEqual(SCENES.map((s) => s.name).sort());
  });

  it.each(SCENES.map((s) => [s.name, s] as const))("%s uses its scene's palette, look and param defaults", (name, scene) => {
    const p = presets[name];
    expect(p.scene).toBe(scene.id);
    expect(p.palette).toBe(scene.palette);
    expect(p.look).toMatchObject(scene.look);
    expect(p.sceneParams[scene.id]).toEqual(Object.fromEntries(scene.params.map((x) => [x.key, x.value])));
  });
});

describe("user presets", () => {
  it("round-trips through storage", () => {
    stubLocalStorage();
    const mine = { ...defaultSettings(), palette: "Abyss" };
    saveUserPresets({ mine });
    expect(loadUserPresets()).toEqual({ mine });
  });

  it("fills missing fields from the defaults", () => {
    stubLocalStorage({ "music-shader:presets": JSON.stringify({ sparse: { palette: "Ember" } }) });
    expect(loadUserPresets().sparse).toEqual({ ...defaultSettings(), palette: "Ember" });
  });

  it.each([
    ["nothing stored", undefined],
    ["corrupt JSON", "{nope"],
    ["a non-object", "42"],
    ["null", "null"],
  ])("is empty for %s", (_label, stored) => {
    stubLocalStorage(stored === undefined ? {} : { "music-shader:presets": stored });
    expect(loadUserPresets()).toEqual({});
  });
});

describe("current settings", () => {
  it("round-trips through storage", () => {
    stubLocalStorage();
    const s = { ...defaultSettings(), scene: SCENES[1].id };
    saveCurrent(s);
    expect(loadCurrent()).toEqual(s);
  });

  it.each([
    ["nothing stored", {}],
    ["corrupt JSON", { "music-shader:current": "{nope" }],
  ])("is null for %s", (_label, stored) => {
    stubLocalStorage(stored);
    expect(loadCurrent()).toBeNull();
  });
});

describe("sceneParamsFor", () => {
  const scene = SCENES[0];
  const [first, ...rest] = scene.params;

  it("fills missing params with defaults and keeps stored ones", () => {
    const s = defaultSettings();
    s.sceneParams = { [scene.id]: { [first.key]: first.value + 1 } };
    const params = sceneParamsFor(s, scene.id);
    expect(params[first.key]).toBe(first.value + 1);
    for (const p of rest) expect(params[p.key]).toBe(p.value);
    expect(s.sceneParams[scene.id]).toBe(params);
  });

  it("gives an empty record for an unknown scene", () => {
    const s = defaultSettings();
    expect(sceneParamsFor(s, "no-such-scene")).toEqual({});
  });
});
