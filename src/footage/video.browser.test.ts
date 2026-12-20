import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sine, SR } from "../analysis/test-signals.ts";
import { meanColor, videoFile } from "../test-browser.ts";
import { FootageVideo } from "./video.ts";

const SECONDS = 4;
let footage: FootageVideo;

beforeAll(async () => {
  const audio = new AudioBuffer({ length: SECONDS * SR, numberOfChannels: 1, sampleRate: SR });
  audio.copyToChannel(new Float32Array(sine(440, SECONDS)), 0);
  footage = await FootageVideo.open(await videoFile((t) => (t < 2 ? "#f00" : "#00f"), audio));
});
afterAll(() => footage.dispose());

/** Which of red and blue the frame to draw is. */
function shown(): string {
  const frame = footage.frame as HTMLCanvasElement | HTMLVideoElement;
  const bitmap = new OffscreenCanvas(footage.width, footage.height);
  bitmap.getContext("2d")!.drawImage(frame, 0, 0);
  const [r, , b] = meanColor(bitmap);
  return r > b ? "red" : "blue";
}

describe("FootageVideo", () => {
  it("knows the file's size and length", () => {
    expect(footage).toMatchObject({ width: 320, height: 180, aspect: 16 / 9 });
    expect(footage.duration).toBeCloseTo(SECONDS, 1);
  });

  it("seeks to the exact frame, forwards and back", async () => {
    await footage.seek(3);
    expect(shown()).toBe("blue");
    await footage.seek(1);
    expect(shown()).toBe("red");
  });

  it("steps through an export's times in order, then lets go of the last frame", async () => {
    const steps = await footage.sequence([1, 1.9, 2.1, 3]);
    const colors: string[] = [];
    for (let i = 0; i < 4; i++) {
      await steps.next();
      colors.push(shown());
    }
    expect(colors).toEqual(["red", "red", "blue", "blue"]);
    steps.done();
    expect(footage.frame === null || footage.frame === footage.element).toBe(true);
  });

  it("follows the song: jumps when far off, plays and pauses with it", async () => {
    const { element } = footage;
    footage.follow(3, false);
    await vi.waitFor(() => expect(element.seeking).toBe(false), 10_000);
    expect(element.currentTime).toBeCloseTo(3, 1);
    expect(footage.frame).toBe(element);
    footage.follow(1, true);
    await vi.waitFor(() => expect(element.paused).toBe(false), 10_000);
    expect(element.currentTime).toBeLessThan(2);
    footage.follow(element.currentTime, false);
    expect(element.paused).toBe(true);
  });

  it("rejects a file the browser can't play", async () => {
    await expect(FootageVideo.open(new File(["not a video"], "x.mp4", { type: "video/mp4" }))).rejects.toThrow("can't play the video track");
  });
});
