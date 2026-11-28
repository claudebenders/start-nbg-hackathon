// Check: the email script uses the same payment rules as the app.
// apps-script/Code.gs runs in Google, so it cannot import site/lib/payments.js. It carries a
// copy of the block between the markers instead. This check fails as soon as the copies differ,
// so the phone and the email script can never disagree about who gets an email.
// Line endings are compared as \n: git may check files out with \r\n on Windows.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BEGIN = "// BEGIN SHARED PAYMENT RULES";
export const END = "// END SHARED PAYMENT RULES";
const FIX = "Change site/lib/payments.js only, then run: node tools/copy-shared.mjs";

// Returns { block, problem }. The block runs from the BEGIN line to the END line, both included.
export function sharedBlock(text, label) {
  const src = String(text).replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const begins = lines.map((l, i) => (l === BEGIN ? i : -1)).filter((i) => i >= 0);
  const ends = lines.map((l, i) => (l === END ? i : -1)).filter((i) => i >= 0);
  if (begins.length !== 1 || ends.length !== 1) {
    return { block: null, problem: `${label} must contain the line "${BEGIN}" once and the line "${END}" once.` };
  }
  if (ends[0] <= begins[0] + 1) return { block: null, problem: `${label}: the shared block is empty or the markers are in the wrong order.` };
  const block = lines.slice(begins[0], ends[0] + 1).join("\n");
  if (/^\s*(import|export)\b/m.test(block)) {
    return { block: null, problem: `${label}: the shared block contains import or export, which Apps Script cannot run.` };
  }
  if (!/^function \w+\(/m.test(block)) return { block: null, problem: `${label}: the shared block has no functions.` };
  return { block, problem: null };
}

export function compareShared(appText, scriptText) {
  const app = sharedBlock(appText, "site/lib/payments.js");
  const script = sharedBlock(scriptText, "apps-script/Code.gs");
  const problems = [app.problem, script.problem].filter(Boolean);
  if (problems.length > 0) return { lines: 0, problems };
  if (app.block === script.block) return { lines: app.block.split("\n").length, problems: [] };
  const a = app.block.split("\n");
  const b = script.block.split("\n");
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  const shown = (line) => (line === undefined ? "(nothing)" : JSON.stringify(line.slice(0, 80)));
  return {
    lines: 0,
    problems: [
      `the payment rules in apps-script/Code.gs differ from site/lib/payments.js at shared line ${i + 1}: ` +
        `payments.js has ${shown(a[i])}, Code.gs has ${shown(b[i])}. ${FIX}`,
    ],
  };
}

export function sharedCode() {
  let appText;
  let scriptText;
  try {
    appText = readFileSync(join(root, "site", "lib", "payments.js"), "utf8");
  } catch (error) {
    return { lines: 0, problems: [`site/lib/payments.js cannot be opened: ${error.message}`] };
  }
  try {
    scriptText = readFileSync(join(root, "apps-script", "Code.gs"), "utf8");
  } catch (error) {
    return { lines: 0, problems: [`apps-script/Code.gs cannot be opened: ${error.message}. The email script must carry the payment rules.`] };
  }
  return compareShared(appText, scriptText);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = sharedCode();
  console.log(
    result.problems.length === 0
      ? `Shared payment rules: Code.gs matches payments.js (${result.lines} lines)`
      : "Shared payment rules: Code.gs and payments.js DIFFER",
  );
  for (const p of result.problems) console.log(`  DIFFER ${p}`);
  process.exit(result.problems.length === 0 ? 0 : 1);
}
