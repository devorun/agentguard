// Cuts the final demo video from the raw recordings in demo/out/ (git-ignored) with ffmpeg (on PATH):
//   node demo/video/cards.mjs   # once: title / closing cards, labels, thumbnail
//   node demo/video/edit.mjs
// Inputs:  demo/out/site/*.webm (record-site.mjs), demo/out/term/*.webm (term-render.mjs),
//          demo/out/voice/scene1..7.wav + scenes.json (tts.py), demo/out/cards/*.png (cards.mjs).
// Outputs: demo/out/agentguard-demo.mp4 (1920x1080, H.264 + AAC, subtitles burned in) and demo/out/agentguard-demo.srt.
// Each scene's footage is exactly as long as its narration (plus a short lead and tail): footage is cut, and when it is
// shorter the last real frame is held (tpad clone). Nothing is generated except the two cards and the small labels.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = join(ROOT, "demo", "out");
const TMP = join(OUT, "edit");
mkdirSync(TMP, { recursive: true });
const FPS = 25;
const LEAD = 0.8; // narration starts this far into scene 1 (over the opening card)
const PRE = 0.15; // pause before the narration of scenes 2-7
const TAIL = 0.3; // pause after each scene's narration
const CLOSE_HOLD = 2.5; // closing card stays up after the last sentence
// Footage is scaled to 1706x960 at the top of the frame; the 120 px band below (site background colour) holds the
// subtitles, so they never cover what the footage shows (rule values, sources, attribution, evidence rows).
const PIC = { w: 1706, h: 960 };
const BAND = "0x17120e";

const voice = JSON.parse(readFileSync(join(OUT, "voice", "scenes.json"), "utf8"));
const site = (n) => join(OUT, "site", `${n}.webm`);
const term = (n) => join(OUT, "term", `${n}.webm`);
const card = (n) => join(OUT, "cards", `${n}.png`);

// Footage per scene: [file, in, out] cuts from the raw recordings (seconds, see site/markers.json and term/markers.json),
// or { image, dur } for a card; xfade = crossfade from the previous cut. Labels: [png, from, to] in scene time.
const SCENES = {
  1: { cuts: [{ image: card("opening"), dur: 4.9 }, { file: site("hero"), in: 2.2, out: 20.0, xfade: 0.4 }], labels: [["label-site", 4.6, 10]] },
  2: { cuts: [{ file: site("check"), in: 3.8, out: 29.475 }], labels: [["label-site", 0, 5]] },
  3: {
    // real Claude Code session: end of typing prompt 1 -> BLOCK -> agent stops; end of typing prompt 2 -> ALLOW (typing/waits trimmed)
    cuts: [{ file: term("claude"), in: 2.6, out: 18.6 }, { file: term("claude"), in: 24.0, out: 36.0 }],
    labels: [["label-claude", 0, 999]],
  },
  4: { cuts: [{ file: site("check"), in: 29.475, out: 49.0 }], labels: [] }, // rule table -> sources + "Data by Coingecko API", held
  5: { cuts: [{ file: site("evidence"), in: 4.2, out: 36.1 }], labels: [] }, // Mallory feed -> evidence -> stricter views (held)
  6: { cuts: [{ file: site("verify"), in: 4.6, out: 16.6 }, { file: term("verify"), in: 1.8, out: 9.5 }], labels: [["label-receipt", 0, 6]] },
  7: { cuts: [{ file: site("agents"), in: 8.5, out: 18.0 }, { image: card("closing"), dur: 12, xfade: 0.5 }], labels: [] },
};

function ff(args, cwd = ROOT) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...args], { cwd, encoding: "utf8" });
  const err = (r.stderr ?? "").split("\n").filter((l) => l && !l.startsWith("Fontconfig error")).join("\n");
  if (r.status !== 0) throw new Error(`ffmpeg failed (${r.status}):\n${err}`);
  if (err) console.warn(err);
}
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---- timeline -------------------------------------------------------------------------------------------------------
const timeline = [];
let t = 0;
for (const n of Object.keys(SCENES).map(Number)) {
  const narr = voice.scenes[n].duration;
  const pre = n === 1 ? LEAD : PRE;
  const len = Math.round((pre + narr + TAIL + (n === 7 ? CLOSE_HOLD : 0)) * FPS) / FPS; // whole frames: no drift on concat
  timeline.push({ n, start: r3(t), voiceAt: r3(t + pre), len, narr });
  t += len;
}
const TOTAL = r3(t);
console.log(`total ${TOTAL.toFixed(2)} s`);

// ---- one video file per scene ---------------------------------------------------------------------------------------
const parts = [];
for (const s of timeline) {
  const spec = SCENES[s.n];
  const args = [];
  const fl = [];
  spec.cuts.forEach((c, i) => {
    const dur = c.image ? c.dur : r3(c.out - c.in);
    c.dur = dur;
    if (c.image) args.push("-loop", "1", "-framerate", String(FPS), "-t", String(dur), "-i", c.image);
    else args.push("-ss", String(c.in), "-t", String(dur), "-i", c.file);
    fl.push(`[${i}:v]fps=${FPS},scale=1920:1080,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
  });
  let cur = "v0";
  let curDur = spec.cuts[0].dur;
  for (let i = 1; i < spec.cuts.length; i++) {
    const c = spec.cuts[i];
    const out = `c${i}`;
    if (c.xfade) {
      fl.push(`[${cur}][v${i}]xfade=transition=fade:duration=${c.xfade}:offset=${r3(curDur - c.xfade)}[${out}]`);
      curDur += c.dur - c.xfade;
    } else {
      fl.push(`[${cur}][v${i}]concat=n=2:v=1:a=0[${out}]`);
      curDur += c.dur;
    }
    cur = out;
  }
  const hold = Math.max(0, r3(s.len - curDur));
  fl.push(`[${cur}]tpad=stop_mode=clone:stop_duration=${hold + 0.2},trim=duration=${s.len},setpts=PTS-STARTPTS[base]`);
  cur = "base";
  spec.labels.forEach(([png, from, to], j) => {
    const idx = spec.cuts.length + j;
    args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.len), "-i", card(png));
    fl.push(`[${cur}][${idx}:v]overlay=0:0:enable='between(t,${from},${Math.min(to, s.len)})'[l${j}]`);
    cur = `l${j}`;
  });
  fl.push(`[${cur}]scale=${PIC.w}:${PIC.h}:flags=lanczos,setsar=1,pad=1920:1080:(ow-iw)/2:0:color=${BAND}[out]`);
  const file = join(TMP, `scene${s.n}.mp4`);
  ff([...args, "-filter_complex", fl.join(";"), "-map", "[out]", "-t", String(s.len), "-r", String(FPS),
    "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p", "-an", file]);
  parts.push(file);
  console.log(`scene ${s.n}: ${s.start.toFixed(2)}-${(s.start + s.len).toFixed(2)} s, footage ${curDur.toFixed(2)} s, held ${hold.toFixed(2)} s`);
}
writeFileSync(join(TMP, "list.txt"), parts.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n") + "\n");
ff(["-f", "concat", "-safe", "0", "-i", join(TMP, "list.txt"), "-c", "copy", join(TMP, "video.mp4")]);

// ---- subtitles (written narration text, sentence cues from tts.py shifted to the scene offsets) -----------------------
const ts = (x) => {
  const ms = Math.round(x * 1000);
  const p = (v, w = 2) => String(v).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const srt = [];
for (const s of timeline) {
  for (const [a, b, text] of voice.scenes[s.n].cues) srt.push(`${srt.length + 1}\n${ts(s.voiceAt + a)} --> ${ts(s.voiceAt + b)}\n${text}\n`);
}
writeFileSync(join(OUT, "agentguard-demo.srt"), srt.join("\n"), "utf8");

// ---- final: narration on the timeline, subtitles burned in, fade from / to black -------------------------------------
const aIn = [];
const aFl = [];
timeline.forEach((s, i) => {
  aIn.push("-i", join(OUT, "voice", `scene${s.n}.wav`));
  aFl.push(`[${i + 1}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${Math.round(s.voiceAt * 1000)}:all=1[a${i}]`);
});
const style = "FontName=Segoe UI Semibold,FontSize=11,PrimaryColour=&H00E2ECF3,BorderStyle=1,Outline=0,Shadow=0,MarginV=3,MarginL=20,MarginR=20";
const vf = `[0:v]subtitles=agentguard-demo.srt:fontsdir=C\\\\:/Windows/Fonts:force_style='${style}',fade=t=in:st=0:d=0.6,fade=t=out:st=${r3(TOTAL - 1.2)}:d=1.2[v]`;
const af = `${aFl.join(";")};${timeline.map((_, i) => `[a${i}]`).join("")}amix=inputs=${timeline.length}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad,atrim=0:${TOTAL}[a]`;
ff(["-i", join(TMP, "video.mp4"), ...aIn, "-filter_complex", `${vf};${af}`, "-map", "[v]", "-map", "[a]", "-t", String(TOTAL),
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-profile:v", "high", "-r", String(FPS),
  "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "agentguard-demo.mp4"], OUT);
writeFileSync(join(TMP, "timeline.json"), JSON.stringify({ total: TOTAL, scenes: timeline }, null, 1));
console.log(`demo/out/agentguard-demo.mp4 + .srt (${srt.length} cues)`);
