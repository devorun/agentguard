// npm run og — renders public/og.png (1200x630 social preview) from public/logo.svg, the single logo source.
// Re-run after replacing logo.svg. Uses the Playwright Chromium installed in node_modules (PLAYWRIGHT_BROWSERS_PATH=0).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
const { chromium } = await import("playwright");

const pub = (f) => fileURLToPath(new URL(`../public/${f}`, import.meta.url));
const logo = readFileSync(pub("logo.svg"), "utf8");
const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.bunny.net/css?family=space-grotesk:500,700|jetbrains-mono:400&display=block">
<style>
  html,body{margin:0;width:1200px;height:630px}
  body{background:radial-gradient(900px 420px at 90% -10%,rgba(182,242,74,.10),transparent 60%),#17120e;color:#f3ece2;
    font-family:"Space Grotesk",sans-serif;display:flex;align-items:center;gap:64px;padding:0 88px;box-sizing:border-box}
  .logo{width:300px;height:300px;flex:none}
  .logo svg{width:100%;height:100%}
  h1{font-size:64px;line-height:1.05;letter-spacing:-0.04em;margin:0 0 22px}
  h1 em{font-style:normal;color:#b6f24a}
  p{font-size:26px;color:#b8aa97;margin:0 0 30px;line-height:1.3}
  .chips{display:flex;gap:12px;font-family:"JetBrains Mono",monospace;font-size:20px}
  .chip{border:2px solid rgba(182,242,74,.4);color:#b6f24a;border-radius:99px;padding:6px 16px}
  .chip.dev{border-color:rgba(245,176,61,.4);color:#f5b03d}
</style></head><body>
<div class="logo">${logo}</div>
<div><h1>Your agent can't buy what it <em>can't sell.</em></h1>
<p>AgentGuard — deterministic, fail-closed pre-trade gate for Solana AI agents.</p>
<div class="chips"><span class="chip">mainnet read</span><span class="chip dev">devnet receipt</span></div></div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(html, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: pub("og.png") });
  console.log("wrote public/og.png");
} finally {
  await browser.close();
}
