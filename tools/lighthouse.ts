/**
 * Lighthouse mobile performance, run N times against one URL; prints each run and the median.
 * Starts its own headless Chrome because Lighthouse's launcher can't connect to Chrome under WSL.
 *
 *   node tools/lighthouse.ts [url] [runs]     reports land in out/lighthouse/run-N.json
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LIGHTHOUSE = "lighthouse@13.8.0";
const PORT = 9334;
const OUT = "out/lighthouse";

interface Report {
  categories: { performance: { score: number } };
  audits: Record<string, { numericValue?: number }>;
}

interface Run {
  perf: number;
  fcp: number;
  lcp: number;
  tbt: number;
  si: number;
}

const url = process.argv[2] ?? "http://127.0.0.1:4173/";
const runs = Number(process.argv[3] ?? 3);
if (!Number.isInteger(runs) || runs < 1) throw new Error(`runs must be a positive integer, got ${process.argv[3]}`);
mkdirSync(OUT, { recursive: true });

const chrome = spawn(
  process.env.CHROME ?? "google-chrome",
  ["--headless=new", "--no-sandbox", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "lh-"))}`, "about:blank"],
  { stdio: "ignore" },
);
try {
  await waitForChrome();
  const results: Run[] = [];
  for (let i = 1; i <= runs; i++) {
    const path = `${OUT}/run-${i}.json`;
    execFileSync("npx", ["-y", LIGHTHOUSE, url, "--form-factor=mobile", "--only-categories=performance", "--output=json", `--output-path=${path}`, `--port=${PORT}`, "--quiet"], {
      stdio: "inherit",
    });
    const run = summarize(JSON.parse(readFileSync(path, "utf8")) as Report);
    results.push(run);
    console.log(`run ${i}: ${format(run)}`);
  }
  const median = (key: keyof Run): number => results.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(results.length / 2)];
  console.log(`median: ${format({ perf: median("perf"), fcp: median("fcp"), lcp: median("lcp"), tbt: median("tbt"), si: median("si") })}`);
} finally {
  chrome.kill();
}

function summarize(r: Report): Run {
  const ms = (id: string): number => Math.round(r.audits[id]?.numericValue ?? NaN);
  return {
    perf: Math.round(r.categories.performance.score * 100),
    fcp: ms("first-contentful-paint"),
    lcp: ms("largest-contentful-paint"),
    tbt: ms("total-blocking-time"),
    si: ms("speed-index"),
  };
}

function format(r: Run): string {
  return `perf ${r.perf}  FCP ${r.fcp} ms  LCP ${r.lcp} ms  TBT ${r.tbt} ms  SI ${r.si} ms`;
}

async function waitForChrome(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/json/version`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error("headless Chrome did not start");
}
