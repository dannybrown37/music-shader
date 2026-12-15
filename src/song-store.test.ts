import { afterEach, describe, expect, it, vi } from "vitest";
import { songStore } from "./song-store.ts";
import { stubLocalStorage } from "./test-storage.ts";

const KEY = "test.notes";
const parse = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
const store = songStore(KEY, parse, (v) => v.length === 0);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("songStore.load", () => {
  it.each([
    ["the parsed entry", JSON.stringify({ song: ["a", 1, "b"] }), ["a", "b"]],
    ["parse's default for a missing song", JSON.stringify({ other: ["x"] }), []],
    ["parse's default for corrupt JSON", "{nope", []],
    ["parse's default when the root is an array", JSON.stringify([["a"]]), []],
    ["parse's default when the root is null", "null", []],
  ])("returns %s", (_label, stored, expected) => {
    stubLocalStorage({ [KEY]: stored });
    expect(store.load("song")).toEqual(expected);
  });
});

describe("songStore.save", () => {
  it.each([
    ["adds a value beside others", { other: ["x"] }, ["a"], { other: ["x"], song: ["a"] }],
    ["deletes on an empty value", { other: ["x"], song: ["a"] }, [], { other: ["x"] }],
  ])("%s", (_label, before, value, after) => {
    const data = stubLocalStorage({ [KEY]: JSON.stringify(before) });
    store.save("song", value);
    expect(JSON.parse(data.get(KEY) ?? "")).toEqual(after);
  });

  it("swallows a full store", () => {
    stubLocalStorage({}, true);
    expect(() => store.save("song", ["a"])).not.toThrow();
  });
});
