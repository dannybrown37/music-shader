import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import type { BrowserConfigOptions } from "vitest/node";

const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".opus"]);
const MIME: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".opus": "audio/ogg",
};

/** Dev-only: lists and serves audio from MUSIC_DIR so the app has a library to pick from. */
function musicLibrary(dir: string): Plugin {
  const root = resolve(dir);
  return {
    name: "music-library",
    configureServer(server) {
      server.middlewares.use("/api/tracks", (_req, res) => {
        const tracks = existsSync(root)
          ? readdirSync(root)
              .filter((f) => AUDIO_EXTENSIONS.has(extname(f).toLowerCase()))
              .sort((a, b) => a.localeCompare(b))
          : [];
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ dir: root, tracks }));
      });
      server.middlewares.use("/tracks/", (req, res, next) => {
        const name = decodeURIComponent((req.url ?? "").split("?")[0].replace(/^\//, ""));
        const file = resolve(root, name);
        if (!file.startsWith(root + sep) || !AUDIO_EXTENSIONS.has(extname(file).toLowerCase()) || !existsSync(file)) {
          next();
          return;
        }
        res.setHeader("Content-Type", MIME[extname(file).toLowerCase()] ?? "application/octet-stream");
        res.setHeader("Content-Length", statSync(file).size);
        createReadStream(file).pipe(res);
      });
    },
  };
}

/** The installed Chrome, as tools/chrome.ts launches it: software WebGL, plus a fake microphone (a beep every second). */
const browser: BrowserConfigOptions = {
  enabled: true,
  headless: true,
  screenshotFailures: false,
  viewport: { width: 1000, height: 700 },
  provider: playwright({
    launchOptions: {
      ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
      args: [
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    },
  }),
  instances: [{ browser: "chromium" }],
};

export default defineConfig({
  // The deploy workflow sets BASE_PATH from Pages config: "/" with the custom domain in public/CNAME.
  base: process.env.BASE_PATH ?? "/",
  // Tests get a generated song (src/test-global-setup.ts), never the developer's own library.
  plugins: [musicLibrary(process.env.VITEST ? "out/test-music" : (process.env.MUSIC_DIR ?? "../deluge-quest/web/public/audio"))],
  // Vitest's browser server inherits strictPort, which would stop two test runs on one machine (say, two worktrees).
  server: { port: 5173, strictPort: !process.env.VITEST },
  worker: { format: "es" },
  test: {
    // The DSP tests are CPU-heavy, and v8 coverage slows them past the 5 s default.
    testTimeout: 30_000,
    projects: [
      { extends: true, test: { name: "node", include: ["src/**/*.test.ts", "tools/**/*.test.ts"], exclude: ["src/**/*.browser.test.ts"] } },
      {
        extends: true,
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.ts"],
          globalSetup: "src/test-global-setup.ts",
          // Software WebGL already uses every core, and runs at a few frames a second.
          fileParallelism: false,
          testTimeout: 120_000,
          hookTimeout: 120_000,
          expect: { poll: { timeout: 20_000 } },
          browser,
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/test-*.ts"],
      thresholds: { lines: 85 },
    },
  },
});
