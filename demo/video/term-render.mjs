// Plays captured terminal sessions (term-capture.mjs) in xterm.js and records them at 1920x1080 with Playwright.
//   node demo/video/term-render.mjs <out-name> <cast.json> [<cast.json> ...]
// The command is typed as captured (--display), then the real output is written with its real timings;
// idle gaps longer than MAX_GAP seconds (waiting for the model / network) are shortened to MAX_GAP.
// xterm.js comes from the tools folder (AGENTGUARD_TOOLS, default ../agentguard-tools next to the repo), not from the repo.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");

const MAX_GAP = 2.5;
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TOOLS = process.env.AGENTGUARD_TOOLS ?? join(ROOT, "..", "agentguard-tools");
const XTERM = join(TOOLS, "term", "node_modules", "@xterm", "xterm");
const OUT = join(ROOT, "demo", "out", "term");
mkdirSync(OUT, { recursive: true });
const [name, ...casts] = process.argv.slice(2);
if (!name || casts.length === 0) throw new Error("usage: term-render.mjs <out-name> <cast.json> ...");
const SIZE = { width: 1920, height: 1080 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const html = `<!doctype html><html><head><meta charset="utf-8">
<style>${readFileSync(join(XTERM, "css", "xterm.css"), "utf8")}
html,body{margin:0;height:100%;background:#17120e}
#t{position:absolute;inset:44px 56px}
</style></head><body><div id="t"></div>
<script>${readFileSync(join(XTERM, "lib", "xterm.js"), "utf8")}</script>
<script>
const term = new Terminal({ cols: 146, rows: 38, convertEol: true, fontFamily: "Cascadia Mono, Consolas, monospace", fontSize: 21, lineHeight: 1.18, cursorBlink: true, scrollback: 5000,
  theme: { background: "#17120e", foreground: "#f3ece2", cursor: "#b6f24a", selectionBackground: "#3a2f25",
    black: "#17120e", red: "#ff5d47", green: "#b6f24a", yellow: "#f5b03d", blue: "#d8c7a8", magenta: "#e7a77c", cyan: "#c9d9a0", white: "#f3ece2",
    brightBlack: "#a09382", brightRed: "#ff7a66", brightGreen: "#c8f76e", brightYellow: "#f7c264", brightBlue: "#e5d6bb", brightMagenta: "#efbb96", brightCyan: "#d6e4b3", brightWhite: "#ffffff" } });
term.open(document.getElementById("t"));
window.w = (s) => new Promise((r) => term.write(s, r));
</script></body></html>`;

const PROMPT = "\x1b[38;2;182;242;74magentguard\x1b[0m \x1b[38;2;160;147;130m$\x1b[0m ";

const browser = await chromium.launch();
const markers = {};
try {
  const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: SIZE } });
  const t0 = Date.now();
  const page = await ctx.newPage();
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const w = (s) => page.evaluate((x) => window.w(x), s);
  await sleep(1200);
  for (const [i, file] of casts.entries()) {
    const c = JSON.parse(readFileSync(file, "utf8"));
    if (i > 0) await sleep(1500);
    await w(PROMPT);
    await sleep(700);
    markers[`cast${i}_typing`] = (Date.now() - t0) / 1000;
    for (const ch of c.display) {
      await w(ch);
      await sleep(c.display.length > 120 ? 9 : 45);
    }
    await sleep(500);
    await w("\r\n");
    markers[`cast${i}_run`] = (Date.now() - t0) / 1000;
    let last = 0;
    for (const [t, data] of c.events) {
      await sleep(Math.min(t - last, MAX_GAP) * 1000);
      last = t;
      await w(data);
    }
    markers[`cast${i}_done`] = (Date.now() - t0) / 1000;
  }
  await w(PROMPT);
  await sleep(3000);
  markers.end = (Date.now() - t0) / 1000;
  const video = page.video();
  await ctx.close();
  renameSync(await video.path(), join(OUT, `${name}.webm`));
} finally {
  await browser.close();
}
const mf = join(OUT, "markers.json");
const all = existsSync(mf) ? JSON.parse(readFileSync(mf, "utf8")) : {};
all[name] = markers;
writeFileSync(mf, JSON.stringify(all, null, 1));
console.log(`${name}.webm`, JSON.stringify(markers));
