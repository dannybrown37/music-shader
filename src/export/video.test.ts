import { afterEach, describe, expect, it, vi } from "vitest";
import { openTarget } from "./video.ts";

describe("openTarget", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("doesn't open the picked file when the encoder chunk fails to load", async () => {
    const createWritable = vi.fn();
    vi.stubGlobal("window", { showSaveFilePicker: () => Promise.resolve({ createWritable }) });
    const codecs = Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
    await expect(openTarget(codecs, "song.mp4", "save")).rejects.toThrow(TypeError);
    expect(createWritable).not.toHaveBeenCalled();
  });
});
