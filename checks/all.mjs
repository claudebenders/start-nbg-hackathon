// Runs every check. This one command is what the hook and the pipeline both call,
// so "it passed on my laptop" and "it passed in the pipeline" mean the same thing.
// A check that crashes counts as failed: when in doubt, it is not done.
import { fileURLToPath } from "node:url";
import { selfTest } from "./self-test.mjs";
import { runCases } from "./run-cases.mjs";
import { goalposts } from "./goalposts.mjs";
import { slopScan } from "./slop-scan.mjs";
import { sharedCode } from "./shared-code.mjs";

function safely(name, check, lines) {
  try {
    return check();
  } catch (error) {
    lines.push(`${name}: CRASHED`, `  BROKEN ${error.message}`);
    return null;
  }
}

export function runAll() {
  const lines = [];
  let ok = true;

  const self = safely("Self-test", selfTest, lines);
  if (!self) ok = false;
  else {
    lines.push(self.problems.length === 0 ? "Self-test: the checks can still fail" : "Self-test: FAILED");
    lines.push(...self.problems.map((p) => `  BROKEN ${p}`));
    if (self.problems.length > 0) ok = false;
  }

  const cases = safely("Real cases", runCases, lines);
  if (!cases) ok = false;
  else {
    lines.push(`Real cases: ${cases.passed} of ${cases.total} correct`);
    lines.push(...cases.problems.map((p) => `  WRONG  ${p}`));
    if (cases.problems.length > 0) ok = false;
  }

  const posts = safely("Confirmed answers", goalposts, lines);
  if (!posts) ok = false;
  else {
    lines.push(
      posts.problems.length > 0
        ? "Confirmed answers: CHANGED without a new confirmation"
        : posts.compared
          ? "Confirmed answers: none changed without a new confirmation"
          : `Confirmed answers: not compared (${posts.note})`,
    );
    lines.push(...posts.problems.map((p) => `  MOVED  ${p}`));
    if (posts.problems.length > 0) ok = false;
  }

  const scan = safely("Slop scan", slopScan, lines);
  if (!scan) ok = false;
  else {
    lines.push(`Slop scan: ${scan.files} files read, ${scan.problems.length} problems`);
    lines.push(...scan.problems.map((p) => `  SLOP   ${p}`));
    if (scan.problems.length > 0) ok = false;
  }

  const shared = safely("Shared payment rules", sharedCode, lines);
  if (!shared) ok = false;
  else {
    lines.push(
      shared.problems.length === 0
        ? `Shared payment rules: Code.gs matches payments.js (${shared.lines} lines)`
        : "Shared payment rules: Code.gs and payments.js DIFFER",
    );
    lines.push(...shared.problems.map((p) => `  DIFFER ${p}`));
    if (shared.problems.length > 0) ok = false;
  }

  lines.push(ok ? "RESULT: all checks passed" : "RESULT: checks FAILED. Not done yet.");
  return { ok, report: lines.join("\n") };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = runAll();
  console.log(result.report);
  process.exit(result.ok ? 0 : 1);
}
