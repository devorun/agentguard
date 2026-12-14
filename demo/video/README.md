# Demo video pipeline

Everything here produces files in `demo/out/` (git-ignored); only the scripts are in the repo. Script and narration: [`../VIDEO_SCRIPT.md`](../VIDEO_SCRIPT.md).

Tools live outside the repo, in a folder next to it (`../agentguard-tools`, override with `AGENTGUARD_TOOLS`):

| Folder | What | Size |
|---|---|---|
| `tts-venv/` | Python venv: `kokoro` 0.9.4 (Apache-2.0), CPU torch, soundfile | ~1.2 GB |
| `hf/` | Hugging Face cache with the Kokoro-82M model (Apache-2.0), set `HF_HOME` to it | ~314 MB |
| `term/` | `@xterm/xterm` for the terminal playback | ~2.6 MB |

Playwright and its Chromium come from `web/node_modules` (`PLAYWRIGHT_BROWSERS_PATH=0`); ffmpeg must be on `PATH`.

| Step | Command | Output |
|---|---|---|
| 1 Site footage (live site, 1920x1080) | `node demo/video/record-site.mjs <blockMint> <receiptId> [scene ...]` | `out/site/*.webm` + `markers.json` |
| 2 Terminal capture (real command, real output with timings) | `node demo/video/term-capture.mjs --out <cast.json> --cwd <repo> --display "<shown>" -- "<run>"` | `out/*.cast.json` |
| 3 Terminal playback in xterm.js (idle gaps capped at 2.5 s) | `node demo/video/term-render.mjs <name> <cast.json> ...` | `out/term/*.webm` + `markers.json` |
| 4 Narration (Kokoro-82M, voice `am_michael`, local) | `HF_HOME=<tools>/hf <tools>/tts-venv/Scripts/python demo/video/tts.py --all --speed 1.1 --gap 0.25` | `out/voice/scene1..7.wav` + `scenes.json` |
| 5 Cards, labels, thumbnail | `node demo/video/cards.mjs` | `out/cards/*.png`, `out/thumbnail.png` |
| 6 Edit | `node demo/video/edit.mjs` | `out/agentguard-demo.mp4` + `.srt` |

The Claude Code scene uses `claude -p` (headless) with `--output-format stream-json`, piped into `agent-view.mjs`, which prints the tool calls, tool results and the agent's text as they are; see the flags in `docs/ILERLEME.md` (Prompt 9 notes).

`edit.mjs` makes each scene exactly as long as its narration: it cuts the recordings at the marker times listed in its `SCENES` table and holds the last real frame where the footage is shorter. The footage is scaled to 1706x960 at the top of the frame so the subtitles sit in their own band below it. If the narration text changes, rerun step 4, then step 6 (and check the cut points against the new sentence timings in `scenes.json`).
