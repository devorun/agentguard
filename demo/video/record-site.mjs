// Records the LIVE site at 1920x1080 with Playwright (real data, real clicks, natural typing and scrolling).
//   node demo/video/record-site.mjs <blockMint> <receiptId> [scene ...]
// One WebM per scene in demo/out/site/, plus markers (seconds from video start) in demo/out/site/markers.json.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Playwright and its Chromium live in web/node_modules (PLAYWRIGHT_BROWSERS_PATH=0).
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");

const SITE = "https://agentguard-gate.vercel.app";
const OUT = fileURLToPath(new URL("../out/site/", import.meta.url));
mkdirSync(OUT, { recursive: true });
const [blockMint, receiptId, ...only] = process.argv.slice(2);
if (!blockMint || !receiptId) throw new Error("usage: record-site.mjs <blockMint> <receiptId> [scene ...]");
const SIZE = { width: 1920, height: 1080 };
const markersFile = `${OUT}markers.json`;
const markers = existsSync(markersFile) ? JSON.parse(readFileSync(markersFile, "utf8")) : {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Smooth in-page scroll (requestAnimationFrame, ease-in-out) to absolute y. */
const animateTo = (page, y, ms) =>
  page.evaluate(
    ([to, dur]) =>
      new Promise((done) => {
        const from = window.scrollY;
        const t0 = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - t0) / dur);
          const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          window.scrollTo(0, from + (to - from) * e);
          if (t < 1) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      }),
    [y, ms],
  );

/** Smooth scroll so that `sel` sits `offset` px below the top. */
async function scrollTo(page, sel, offset = 90, ms = 1400) {
  const y = await page.evaluate(
    ([s, o]) => {
      const el = document.querySelector(s);
      return el ? Math.max(0, el.getBoundingClientRect().top + window.scrollY - o) : window.scrollY;
    },
    [sel, offset],
  );
  await animateTo(page, y, ms);
}

async function typeInto(page, sel, text, delay = 45) {
  await page.click(sel, { clickCount: 3 });
  await page.keyboard.press("Backspace");
  await page.type(sel, text, { delay });
}

const SCENES = {
  // 1 · hero
  async hero(page, mark) {
    mark("start");
    await sleep(9000);
    await scrollTo(page, "#how", 90, 2600);
    mark("how");
    await sleep(6000);
  },
  // 2 + 4 · live check of a no-sell-route token, then the rule table, sources and attribution
  async check(page, mark) {
    await sleep(1500);
    await scrollTo(page, "#check", 80, 1600);
    mark("check-section");
    await sleep(1200);
    await typeInto(page, "#mint", blockMint);
    await typeInto(page, "#amount", "250", 120);
    await sleep(700);
    mark("submit");
    await page.click("#check form button[type=submit]");
    await page.waitForSelector("#check .decision", { timeout: 40_000 });
    mark("decision");
    await sleep(1000);
    await scrollTo(page, "#check .decision", 80, 1400);
    await sleep(6000);
    const toggle = page.locator("#check .decision button[aria-expanded]");
    if (await toggle.count()) {
      await toggle.first().click();
      mark("all-rules");
    }
    await sleep(800);
    await scrollTo(page, "#check .decision h3", 80, 1500);
    mark("rules");
    await sleep(6000);
    // slow read down the rule table to the sources and attribution
    const bottom = await page.evaluate(() => {
      const c = document.querySelector("#check .decision");
      return c ? c.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 40 : window.scrollY;
    });
    await animateTo(page, bottom, 12000);
    mark("sources");
    await sleep(6000);
  },
  // 5 · Mallory feed, evidence groups, stricter views (by source)
  async evidence(page, mark) {
    await sleep(1200);
    await scrollTo(page, "#mallory", 70, 1800);
    mark("mallory");
    await sleep(7000);
    await scrollTo(page, "#evidence", 70, 1600);
    mark("evidence");
    await sleep(7000);
    await scrollTo(page, ".stricter", 70, 1600);
    mark("stricter");
    await sleep(14000);
  },
  // 6 · verify a Mallory Decision Receipt in the browser
  async verify(page, mark) {
    await sleep(1200);
    await scrollTo(page, "#verify", 70, 1800);
    mark("verify-section");
    await sleep(1500);
    await typeInto(page, "#rid", receiptId, 150);
    await sleep(600);
    mark("submit");
    await page.click("#verify form button[type=submit]");
    await page.waitForSelector("#verify .result-banner", { timeout: 40_000 });
    mark("result");
    await sleep(9000);
  },
  // 7 · for agents (one-line MCP install) and the footer with the repo link
  async agents(page, mark) {
    await sleep(1200);
    await scrollTo(page, "#agents", 70, 1800);
    mark("agents");
    await sleep(9000);
    await animateTo(page, await page.evaluate(() => document.body.scrollHeight - window.innerHeight), 2200);
    mark("footer");
    await sleep(7000);
  },
};

const browser = await chromium.launch();
const errors = [];
try {
  for (const [name, run] of Object.entries(SCENES)) {
    if (only.length && !only.includes(name)) continue;
    const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, colorScheme: "dark", recordVideo: { dir: OUT, size: SIZE } });
    const t0 = Date.now();
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(SITE, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const m = { loaded: (Date.now() - t0) / 1000 };
    await run(page, (k) => (m[k] = (Date.now() - t0) / 1000));
    m.end = (Date.now() - t0) / 1000;
    const video = page.video();
    await ctx.close();
    const file = `${OUT}${name}.webm`;
    renameSync(await video.path(), file);
    markers[name] = m;
    console.log(`${name}.webm`, JSON.stringify(m));
  }
} finally {
  await browser.close();
  writeFileSync(markersFile, JSON.stringify(markers, null, 1));
}
console.log(errors.length ? `console errors:\n${errors.join("\n")}` : "console errors: none");
