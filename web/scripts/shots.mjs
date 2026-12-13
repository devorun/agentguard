// npm run shots [-- <url>] — screenshots of the LIVE panel (desktop 1440 px, mobile 390 px) into web/screenshots/,
// plus a console-error check and a WCAG contrast report of the theme's text colours.
// Real data only: SOL $250 check (ALLOW expected), a recent Mallory BLOCK mint re-checked live, Mallory feed,
// evidence, receipt 12 verified in the browser. Uses the Playwright Chromium in node_modules (PLAYWRIGHT_BROWSERS_PATH=0).
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = await import("playwright");

const SITE = process.argv[2] ?? "https://agentguard-web.devorun.workers.dev";
const API = "https://agentguard-api.devorun.workers.dev";
const OUT = fileURLToPath(new URL("../screenshots/", import.meta.url));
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
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: vp.viewport, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch, colorScheme: "dark" });
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && errors.push(`${vp.name}: ${m.text()}`));
    page.on("pageerror", (e) => errors.push(`${vp.name}: ${e.message}`));
    await page.goto(SITE, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const shot = async (name, sel) => {
      const path = `${OUT}${vp.name}-${name}.png`;
      if (sel) await page.locator(sel).screenshot({ path });
      else await page.screenshot({ path });
      report.push(`${vp.name}-${name}.png`);
    };

    await shot("1-hero");
    // the sticky nav would cover the top of section screenshots
    await page.evaluate(() => document.querySelector(".nav")?.style.setProperty("display", "none"));

    const allow = await runCheck(page, "So11111111111111111111111111111111111111112");
    await page.waitForTimeout(400);
    await shot("2-check-sol", "#check");
    report.push(`  SOL $250 → ${allow}`);

    let block = "none";
    for (const m of blockMints.slice(0, 3)) {
      block = await runCheck(page, m);
      report.push(`  ${m} → ${block}`);
      if (block === "BLOCK") break;
    }
    await page.waitForTimeout(400);
    await shot("3-check-block", "#check");

    await page.locator("#mallory").scrollIntoViewIfNeeded();
    await page.waitForSelector("#mallory tbody tr td a");
    await shot("4-mallory", "#mallory");

    await page.waitForSelector("#evidence .group");
    await shot("5-evidence", "#evidence");

    await page.fill("#rid", "12");
    await page.click("#verify form button[type=submit]");
    await page.waitForSelector("#verify .result-banner", { timeout: 30_000 });
    report.push(`  verify 12 → ${(await page.locator("#verify .result-banner .big-verdict").innerText()).trim()}`);
    await shot("6-verify", "#verify");

    await shot("7-agents", "#agents");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) errors.push(`${vp.name}: horizontal overflow ${overflow}px`);
    // offenders: elements wider than the viewport
    if (overflow > 0) report.push("  overflow: " + (await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest(".table-wrap, .code")).slice(0, 5).map((e) => e.tagName + "." + e.className).join(", "))));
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

console.log("\nscreenshots (web/screenshots/):");
for (const r of report) console.log(r.startsWith("  ") ? r : `  ${r}`);
console.log(`\nconsole errors: ${errors.length === 0 ? "none" : errors.join(" | ")}`);
console.log(`low contrast pairs: ${lowContrast.length === 0 ? "none" : lowContrast.join("; ")}`);
process.exitCode = errors.length || lowContrast.length ? 1 : 0;
