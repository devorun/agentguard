// Renders the still images of the demo video with Playwright (Chromium from web/node_modules, PLAYWRIGHT_BROWSERS_PATH=0):
//   node demo/video/cards.mjs
// demo/out/cards/opening.png + closing.png (1920x1080, site colours, logo from web/public/logo.svg),
// label-*.png (transparent 1920x1080 overlays: small on-screen labels) and demo/out/thumbnail.png (1280x720).
// Nothing here imitates UI: cards are plain text on the site background.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = join(ROOT, "demo", "out", "cards");
mkdirSync(OUT, { recursive: true });
const LOGO = readFileSync(join(ROOT, "web", "public", "logo.svg"), "utf8").replace(/<\?xml[^>]*>/, "");

// Site palette (web/src/styles.css): warm dark background, cream text, lime brand.
const BG = "#17120e";
const TEXT = "#f3ece2";
const MUTED = "#a09382";
const LIME = "#b6f24a";

const head = `<meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.bunny.net/css?family=space-grotesk:400,500,700|jetbrains-mono:400,500&display=swap">
<style>
*{box-sizing:border-box;margin:0}
html,body{width:100%;height:100%}
body{font-family:"Space Grotesk",system-ui,sans-serif;color:${TEXT}}
.mono{font-family:"JetBrains Mono",ui-monospace,monospace}
.card{width:100%;height:100%;background:${BG};display:flex;align-items:center;justify-content:center;
  background-image:radial-gradient(ellipse 60% 50% at 50% 45%, rgba(182,242,74,.07), transparent 70%)}
.logo svg{width:100%;height:100%;display:block}
.lime{color:${LIME}}
.muted{color:${MUTED}}
.label{position:absolute;top:6px;right:14px;padding:6px 12px;border-radius:999px;font:500 15px/1 "JetBrains Mono",monospace;
  color:${TEXT};background:rgba(23,18,14,.92);border:1px solid rgba(182,242,74,.55);display:flex;gap:10px;align-items:center}
.label i{width:9px;height:9px;border-radius:2px;background:${LIME};display:block}
</style>`;

const opening = (scale = 1) => `<!doctype html><html><head>${head}</head><body>
<div class="card"><div style="display:flex;align-items:center;gap:${72 * scale}px">
  <div class="logo" style="width:${300 * scale}px;height:${300 * scale}px">${LOGO}</div>
  <div>
    <div class="mono muted" style="font-size:${22 * scale}px;letter-spacing:.18em;text-transform:uppercase">Pre-trade gate for Solana AI agents</div>
    <div style="font-weight:700;font-size:${108 * scale}px;line-height:1.02;margin-top:${18 * scale}px">AgentGuard</div>
    <div style="font-weight:500;font-size:${50 * scale}px;line-height:1.15;margin-top:${22 * scale}px">Your agent can’t buy<br>what it <span class="lime">can’t sell.</span></div>
  </div>
</div></div></body></html>`;

const closing = `<!doctype html><html><head>${head}</head><body>
<div class="card"><div style="display:flex;flex-direction:column;align-items:center;text-align:center">
  <div class="logo" style="width:200px;height:200px">${LOGO}</div>
  <div style="font-weight:700;font-size:76px;margin-top:34px">AgentGuard</div>
  <div style="font-weight:500;font-size:38px;margin-top:10px">Your agent can’t buy what it <span class="lime">can’t sell.</span></div>
  <div class="mono" style="font-size:34px;margin-top:58px;line-height:1.6">
    <div class="lime">agentguard-gate.vercel.app</div>
    <div>github.com/devorun/agentguard</div>
  </div>
  <div style="font-size:28px;margin-top:44px">Data by Coingecko API</div>
  <div class="muted" style="font-size:24px;margin-top:10px">Free and open source (MIT)</div>
</div></div></body></html>`;

const label = (text) => `<!doctype html><html><head>${head}<style>html,body{background:transparent}</style></head><body>
<div class="label"><i></i>${text}</div></body></html>`;

const LABELS = {
  "label-site": "Live site · agentguard-gate.vercel.app",
  "label-claude": "Real Claude Code session · MCP",
  "label-receipt": "Mainnet read · devnet receipt",
};

const browser = await chromium.launch();
try {
  const shot = async (html, file, size, transparent = false) => {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: file, omitBackground: transparent });
    await page.close();
    console.log(file.slice(ROOT.length));
  };
  const FULL = { width: 1920, height: 1080 };
  await shot(opening(), join(OUT, "opening.png"), FULL);
  await shot(closing, join(OUT, "closing.png"), FULL);
  for (const [name, text] of Object.entries(LABELS)) await shot(label(text), join(OUT, `${name}.png`), FULL, true);
  await shot(opening(2 / 3), join(ROOT, "demo", "out", "thumbnail.png"), { width: 1280, height: 720 });
} finally {
  await browser.close();
}
