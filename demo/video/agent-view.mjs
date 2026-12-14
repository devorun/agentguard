// Reads `claude -p ... --output-format stream-json --verbose` from stdin and prints it as a readable transcript:
// tool calls with their input, tool results verbatim, the agent's text verbatim, and the final result line.
// Nothing is added or reworded; the session's system/init event (paths, ids) is not printed.
import { createInterface } from "node:readline";

const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const LIME = "\x1b[38;2;182;242;74m";
const AMBER = "\x1b[38;2;245;176;61m";
const RESET = "\x1b[0m";
const out = (s) => process.stdout.write(s + "\n");

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let ev;
  try {
    ev = JSON.parse(line);
  } catch {
    return;
  }
  if (ev.type === "assistant") {
    for (const c of ev.message?.content ?? []) {
      if (c.type === "tool_use") out(`\n${LIME}●${RESET} ${BOLD}${c.name}${RESET}(${JSON.stringify(c.input)})`);
      else if (c.type === "text" && c.text.trim()) out(`\n${BOLD}Claude:${RESET} ${c.text.trim()}`);
    }
  } else if (ev.type === "user") {
    for (const c of ev.message?.content ?? []) {
      if (c.type !== "tool_result") continue;
      const text = Array.isArray(c.content) ? c.content.filter((x) => x.type === "text").map((x) => x.text).join("\n") : String(c.content ?? "");
      out(`${AMBER}  ⎿ tool result${RESET}`);
      for (const l of text.split("\n")) out(`${DIM}    ${l}${RESET}`);
    }
  } else if (ev.type === "result") {
    out(`\n${DIM}[session ${ev.subtype}: ${ev.num_turns} turns, ${(ev.duration_ms / 1000).toFixed(1)} s]${RESET}`);
  }
});
