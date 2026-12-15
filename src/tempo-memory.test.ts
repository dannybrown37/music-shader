import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTempoFactor, nextTempoFactor, parseTempoFactors, saveTempoFactor } from "./tempo-memory.ts";
import { stubLocalStorage } from "./test-storage.ts";

const KEY = "music-shader.tempo-factors";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadTempoFactor", () => {
  it.each([
    ["a remembered factor", JSON.stringify({ song: 2 }), 2],
    ["1 for an unknown song", JSON.stringify({ other: 0.5 }), 1],
    ["1 for an invalid entry", JSON.stringify({ song: 3 }), 1],
    ["1 for corrupt JSON", "{nope", 1],
  ])("returns %s", (_label, stored, expected) => {
    stubLocalStorage({ [KEY]: stored });
    expect(loadTempoFactor("song")).toBe(expected);
  });

  it("returns 1 when nothing is stored", () => {
    stubLocalStorage();
    expect(loadTempoFactor("song")).toBe(1);
  });
});

describe("saveTempoFactor", () => {
  it.each([
    ["stores a correction", { other: 0.5 }, 2, { other: 0.5, song: 2 }],
    ["deletes the entry at 1", { other: 0.5, song: 2 }, 1, { other: 0.5 }],
    ["drops invalid entries on the way", { junk: 7 }, 0.5, { song: 0.5 }],
  ] as const)("%s", (_label, before, factor, after) => {
    const data = stubLocalStorage({ [KEY]: JSON.stringify(before) });
    saveTempoFactor("song", factor);
    expect(JSON.parse(data.get(KEY) ?? "")).toEqual(after);
  });

  it("swallows a full store", () => {
    stubLocalStorage({}, true);
    expect(() => saveTempoFactor("song", 2)).not.toThrow();
  });
});

describe("parseTempoFactors", () => {
  it.each([
    [{ a: 2, b: 0.5, c: 1 }, { a: 2, b: 0.5, c: 1 }],
    [{ a: 3, b: "2", c: null, d: 0.5 }, { d: 0.5 }],
    [null, {}],
    [[2, 0.5], {}],
    ["junk", {}],
  ])("keeps only valid factors from %j", (raw, expected) => {
    expect(parseTempoFactors(raw)).toEqual(expected);
  });
});

describe("nextTempoFactor", () => {
  it.each([
    [1, 2],
    [2, 0.5],
    [0.5, 1],
  ] as const)("%f is followed by %f", (factor, expected) => {
    expect(nextTempoFactor(factor)).toBe(expected);
  });
});
