import { drumPattern, melody, pad, SR } from "./analysis/test-signals.ts";

/** Named like a library file, so the app splits it into title "Test Song" and subtitle "2024 · edm". */
export const SONG_NAME = "Test Song [2024, edm].wav";
/** The query that opens the app with the song loaded. */
export const TRACK = `track=${encodeURIComponent(SONG_NAME)}`;
export const SONG_BPM = 124;

/** A quiet pad, a loud drum section, a melody break, then drums again: enough structure for sections and a cast. */
export function testSong(partSeconds = 8): Float32Array {
  const drums = drumPattern(SONG_BPM, partSeconds).audio;
  const parts = [pad(partSeconds, 0.02), drums, melody(partSeconds).audio, drums];
  const song = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    song.set(part, at);
    at += part.length;
  }
  return song;
}

/** 16-bit mono WAV. */
export function encodeWav(samples: Float32Array): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const ascii = (at: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SR, true);
  view.setUint32(28, SR * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return view.buffer;
}
