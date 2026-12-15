import { describe, expect, it } from "vitest";
import { ANALYSIS_VERSION } from "../analysis/types.ts";
import { cacheKey } from "./cache.ts";

describe("cacheKey", () => {
  it.each([
    ["song.mp3", 1234, `v${ANALYSIS_VERSION}:1234:song.mp3`],
    ["a:b.wav", 0, `v${ANALYSIS_VERSION}:0:a:b.wav`],
  ])("%s (%i bytes) → %s", (name, bytes, expected) => {
    expect(cacheKey(name, bytes)).toBe(expected);
  });

  it("changes with the file size, so a re-export of the same name is re-analysed", () => {
    expect(cacheKey("song.mp3", 1)).not.toBe(cacheKey("song.mp3", 2));
  });
});
