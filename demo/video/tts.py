"""Local narration with Kokoro-82M (Apache-2.0). No network TTS service.

Usage (tool venv outside the repo, see demo/video/README.md):
  python demo/video/tts.py --scene 1 --voice af_heart --out demo/out/voice-sample.wav
  python demo/video/tts.py --all --voice af_heart --outdir demo/out/voice

Narration text is read from demo/VIDEO_SCRIPT.md ("### <n> · ..." sections), so the script stays the single source.
For --all it writes one WAV per scene plus scenes.json (durations + sentence timings for the subtitles).
"""
import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 24000
ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "demo" / "VIDEO_SCRIPT.md"
# Pronunciation helpers: spoken form only, subtitles keep the written text.
SPOKEN = [
    (r"\bAgentGuard\b", "Agent Guard"),
    (r"\bagentguard check\b", "agent guard check"),
    (r"\bLLM\b", "L L M"),
    (r"\bSHA-256\b", "S H A two fifty-six"),
    (r"\bRPC\b", "R P C"),
    (r"\bMCP\b", "M C P"),
    (r"\bSOL\b", "Sol"),
    (r"\bTypeScript\b", "Type Script"),
    (r"\bCoinGecko\b", "Coin Gecko"),
    (r"\bonchain\b", "on-chain"),
    (r"(\d+)%", r"\1 percent"),
]


def scenes() -> dict[int, str]:
    text = SCRIPT.read_text(encoding="utf-8")
    body = text.split("## Narration", 1)[1].split("\n## ", 1)[0]
    out = {}
    for m in re.finditer(r"^### (\d+) · [^\n]*\n(.*?)(?=^### |\Z)", body, re.S | re.M):
        out[int(m.group(1))] = " ".join(m.group(2).strip().split("\n\n")[0].split())  # narration = first paragraph
    return out


def sentences(t: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+", t.strip()) if s]


def spoken(s: str) -> str:
    for a, b in SPOKEN:
        s = re.sub(a, b, s)
    return s


def synth(pipe, text: str, voice: str, speed: float, gap: float):
    """One clip per sentence, joined with a short pause; returns audio + [(start, end, written sentence)]."""
    parts, cues, t = [], [], 0.0
    pause = np.zeros(int(SR * gap), dtype=np.float32)
    for sent in sentences(text):
        audio = [a.numpy() if hasattr(a, "numpy") else np.asarray(a) for _, _, a in pipe(spoken(sent), voice=voice, speed=speed, split_pattern=None)]
        clip = np.concatenate(audio).astype(np.float32)
        cues.append((round(t, 3), round(t + len(clip) / SR, 3), sent))
        parts += [clip, pause]
        t += (len(clip) + len(pause)) / SR
    return np.concatenate(parts[:-1]), cues


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scene", type=int)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--voice", default="am_michael")
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--gap", type=float, default=0.28, help="pause between sentences, seconds")
    ap.add_argument("--out", default="demo/out/voice-sample.wav")
    ap.add_argument("--outdir", default="demo/out/voice")
    a = ap.parse_args()

    from kokoro import KPipeline

    pipe = KPipeline(lang_code=a.voice[0], repo_id="hexgrad/Kokoro-82M")
    sc = scenes()
    if a.all:
        outdir = ROOT / a.outdir
        outdir.mkdir(parents=True, exist_ok=True)
        meta = {}
        for n, text in sorted(sc.items()):
            audio, cues = synth(pipe, text, a.voice, a.speed, a.gap)
            sf.write(outdir / f"scene{n}.wav", audio, SR)
            meta[n] = {"duration": round(len(audio) / SR, 3), "cues": cues}
            print(f"scene {n}: {len(audio) / SR:.2f} s")
        (outdir / "scenes.json").write_text(json.dumps({"voice": a.voice, "speed": a.speed, "scenes": meta}, indent=1), encoding="utf-8")
        print(f"total narration: {sum(m['duration'] for m in meta.values()):.2f} s")
        return 0
    if a.scene not in sc:
        print(f"no scene {a.scene}; have {sorted(sc)}", file=sys.stderr)
        return 1
    audio, _ = synth(pipe, sc[a.scene], a.voice, a.speed, a.gap)
    out = ROOT / a.out
    out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(out, audio, SR)
    print(f"{out.relative_to(ROOT)}: {len(audio) / SR:.2f} s, voice {a.voice}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
