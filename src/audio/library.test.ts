import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTrack, listTracks, titleFromFilename } from "./library.ts";

describe("titleFromFilename", () => {
  it.each([
    ["Haus of You [2019, edm].mp3", "Haus of You", "2019 · edm"],
    ["Inspirational Robots (were created by people) [2025, edm].mp3", "Inspirational Robots (were created by people)", "2025 · edm"],
    ["plain-song.wav", "plain-song", ""],
    ["Odd [ , ].flac", "Odd", ""],
  ])("%s → %s / %s", (name, title, subtitle) => {
    expect(titleFromFilename(name)).toEqual({ title, subtitle });
  });
});

describe("listTracks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const respond = (body: unknown, ok = true): void => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => body })));
  };

  it.each([
    ["the string tracks", { tracks: ["a.mp3", 3, "b.wav"] }, ["a.mp3", "b.wav"]],
    ["nothing without a tracks array", { tracks: "a.mp3" }, []],
    ["nothing for a null body", null, []],
  ])("returns %s", async (_label, body, expected) => {
    respond(body);
    expect(await listTracks()).toEqual(expected);
  });

  it("returns nothing on an HTTP error", async () => {
    respond({ tracks: ["a.mp3"] }, false);
    expect(await listTracks()).toEqual([]);
  });

  it.each([
    ["a network failure", new TypeError("fetch failed")],
    ["a non-JSON body", new SyntaxError("Unexpected token")],
  ])("returns nothing on %s", async (_label, err) => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(err)));
    expect(await listTracks()).toEqual([]);
  });

  it("never asks for the list in a production build, where nothing serves it", async () => {
    vi.stubEnv("DEV", false);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await listTracks()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rethrows unexpected errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new RangeError("bug"))));
    await expect(listTracks()).rejects.toThrow("bug");
  });
});

describe("fetchTrack", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests the encoded name and returns its bytes", async () => {
    const bytes = new ArrayBuffer(3);
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => bytes }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchTrack("Song [x].mp3")).toBe(bytes);
    expect(fetchMock).toHaveBeenCalledWith("/tracks/Song%20%5Bx%5D.mp3");
  });

  it("throws with the HTTP status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    await expect(fetchTrack("gone.mp3")).rejects.toThrow("could not load gone.mp3: HTTP 404");
  });
});
