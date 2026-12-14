// Runs one real shell command and records its output with timings (asciinema-like JSON), for term-render.mjs.
//   node demo/video/term-capture.mjs --out demo/out/x.cast.json --cwd <dir> --display "<command as shown>" -- "<command run by bash>"
// --display is what the terminal shows as typed; it may differ from the real command only by the executable path
// (the Claude Code binary lives in a per-user folder that must not appear on screen).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const cmd = args.slice(args.indexOf("--") + 1).join(" ");
const out = opt("--out");
const display = opt("--display") ?? cmd;
if (!out || !cmd) {
  console.error("usage: --out <file> [--cwd dir] [--display text] -- <command>");
  process.exitCode = 1;
} else {
  // The host app's Claude variables are not passed on: the run is a separate, standalone Claude Code session (own login).
  const env = { ...process.env, FORCE_COLOR: "1" };
  for (const k of Object.keys(env)) if (/^CLAUDE|^ANTHROPIC_BASE_URL$/.test(k)) delete env[k];
  const t0 = Date.now();
  const events = [];
  const p = spawn("bash", ["-c", cmd], { cwd: opt("--cwd") ?? process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] });
  const rec = (d) => {
    const s = d.toString("utf8");
    events.push([(Date.now() - t0) / 1000, s]);
    process.stdout.write(s);
  };
  p.stdout.on("data", rec);
  p.stderr.on("data", rec);
  p.on("close", (code) => {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ display, recorded_at: new Date(t0).toISOString(), exit: code, duration: (Date.now() - t0) / 1000, events }, null, 1));
    console.error(`\n[captured ${events.length} chunks, ${((Date.now() - t0) / 1000).toFixed(1)} s, exit ${code}] -> ${out}`);
    process.exitCode = code ?? 1;
  });
}
