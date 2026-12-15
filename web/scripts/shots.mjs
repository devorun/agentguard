// npm run shots [-- <site-url> [<api-url>]] — screenshots of the LIVE site (desktop 1440 px, mobile 390 px) into
// web/screenshots/v2/, plus a console-error check, a horizontal-overflow check and a WCAG contrast report of the theme's
// text colours. Real data only: the hero's own SOL $250 check, a recent Mallory BLOCK mint re-checked live in the check
// panel, Mallory feed, evidence, receipt 12 verified in the browser. One full-page shot per viewport + section shots.
// Uses the Playwright Chromium in node_modules (PLAYWRIGHT_BROWSERS_PATH=0).
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = await import("playwright");

const SITE = process.argv[2] ?? "https://agentguard-gate.vercel.app";
const API = process.argv[3] ?? `${SITE}/api`;
const OUT = fileURLToPath(new URL("../screenshots/v2/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  { name: "mobile", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
];

const recent = (await (await fetch(`${API}/evidence/recent?limit=50`)).json()).decisions;
const blockMints = recent.filter((r) => r.decision === "BLOCK").map((r) => r.mint);

async function runCheck(page, mint, amount = "250") {
  await page.fill("#mint", mint);
  await page.fill("#amount", amount);
  await page.click("#check form button[type=submit]");
  await page.waitForSelector("#check .decision, #check .error", { timeout: 30_000 });
  return (await page.locator("#check .big-verdict, #check .error").first().innerText()).trim();
}

const browser = await chromium.launch();
const errors = [];
const report = [];
try {
  for (const [i, vp] of VIEWPORTS.entries()) {
    // /check is limited to 10 per minute per IP: give the second viewport a fresh window
    if (i > 0) await new Promise((r) => setTimeout(r, 62_000));
    const ctx = await browser.newContext({ viewport: vp.viewport, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch, colorScheme: "dark" });
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && errors.push(`${vp.name}: ${m.text()}`));
    page.on("pageerror", (e) => errors.push(`${vp.name}: ${e.message}`));
    await page.goto(SITE, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForSelector(".hero-card .big-verdict, .hero-card .hc-error", { timeout: 30_000 });
    report.push(`${vp.name}: hero SOL $250 → ${(await page.locator(".hero-card .big-verdict, .hero-card .hc-error").first().innerText()).trim()}`);
    await page.waitForTimeout(900); // reveal transitions above the fold
    const shot = async (name, sel) => {
      const path = `${OUT}${vp.name}-${name}.png`;
      if (!sel) await page.screenshot({ path });
      else {
        // the section without its top padding, with a small margin around the content
        const el = page.locator(sel);
        await el.scrollIntoViewIfNeeded();
        const box = await el.boundingBox();
        const pt = await el.evaluate((e) => parseFloat(getComputedStyle(e).paddingTop) || 0);
        const m = vp.viewport.width < 600 ? 16 : 40;
        const x = Math.max(0, box.x - m);
        const top = box.y + (await page.evaluate(() => window.scrollY)) + pt - m;
        await page.screenshot({ path, fullPage: true, clip: { x, y: top, width: Math.min(vp.viewport.width - x, box.width + 2 * m), height: box.height - pt + 2 * m } });
      }
      report.push(`${vp.name}-${name}.png`);
    };
    await shot("1-hero");

    let block = "none";
    for (const m of blockMints.slice(0, 3)) {
      block = await runCheck(page, m);
      report.push(`  ${m} → ${block}`);
      if (block === "BLOCK") break;
    }
    await page.fill("#rid", "12");
    await page.click("#verify form button[type=submit]");
    await page.waitForSelector("#verify .result-banner", { timeout: 30_000 });
    report.push(`  verify 12 → ${(await page.locator("#verify .result-banner .big-verdict").innerText()).trim()}`);
    await page.waitForSelector("#mallory tbody tr td a");
    await page.waitForSelector("#evidence .group");

    // walk the page so every scroll reveal has run, then shoot it whole (the fixed nav sits at the top)
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < h; y += 500) {
      await page.evaluate((y) => window.scrollTo(0, y), y);
      await page.waitForTimeout(80);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}${vp.name}-0-full.png`, fullPage: true });
    report.push(`${vp.name}-0-full.png`);

    // section shots without the fixed nav over them
    await page.evaluate(() => document.querySelector(".nav")?.style.setProperty("display", "none"));
    await shot("2-problem", "#problem");
    await shot("3-how", "#how");
    await shot("4-check-block", "#check");
    await shot("5-agents", "#agents");
    await shot("6-evidence", "#evidence");
    await shot("7-verify", "#verify");
    await shot("8-faq", "#faq");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) errors.push(`${vp.name}: horizontal overflow ${overflow}px`);
    await ctx.close();
  }
} finally {
  await browser.close();
}

// WCAG 2.x contrast of the theme's text colours on the page background and on cards.
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const lum = (h) => {
  const [r, g, b] = hex(h);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const TEXT = { text: "#f3ece2", muted: "#b8aa97", faint: "#a09382", lime: "#b6f24a", amber: "#f5b03d", red: "#ff5d47" };
const BG = { bg: "#17120e", surface: "#231c16", "surface-2": "#2c241c" };
const lowContrast = [];
console.log("contrast (WCAG AA needs 4.5 for body text):");
for (const [bn, bv] of Object.entries(BG)) {
  console.log(`  on ${bn}: ` + Object.entries(TEXT).map(([tn, tv]) => {
    const r = ratio(tv, bv);
    if (r < 4.5) lowContrast.push(`${tn} on ${bn} ${r.toFixed(2)}`);
    return `${tn} ${r.toFixed(2)}`;
  }).join(", "));
}
console.log(`  dark ink on lime (primary button): ${ratio("#17120e", "#b6f24a").toFixed(2)}`);

console.log("\nscreenshots (web/screenshots/v2/):");
for (const r of report) console.log(r.startsWith("  ") ? r : `  ${r}`);
console.log(`\nconsole errors: ${errors.length === 0 ? "none" : errors.join(" | ")}`);
console.log(`low contrast pairs: ${lowContrast.length === 0 ? "none" : lowContrast.join("; ")}`);
process.exitCode = errors.length || lowContrast.length ? 1 : 0;
