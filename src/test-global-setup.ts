import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeWav, SONG_NAME, testSong } from "./test-song.ts";

/** The music library the dev-server plugin serves to browser tests (see vite.config.ts). */
export default function setup(): void {
  const dir = join(import.meta.dirname, "../out/test-music");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, SONG_NAME), new Uint8Array(encodeWav(testSong())));
}
