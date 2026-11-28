// Copies the shared payment rules from site/lib/payments.js into apps-script/Code.gs.
// Usage: node tools/copy-shared.mjs
// Only the lines from "// BEGIN SHARED PAYMENT RULES" to "// END SHARED PAYMENT RULES" in Code.gs
// are replaced. Code.gs keeps the line endings it already has.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { sharedBlock, BEGIN, END, compareShared } from "../checks/shared-code.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appPath = join(root, "site", "lib", "payments.js");
const scriptPath = join(root, "apps-script", "Code.gs");

const app = sharedBlock(readFileSync(appPath, "utf8"), "site/lib/payments.js");
if (app.problem) {
  console.error(app.problem);
  process.exit(1);
}
const scriptText = readFileSync(scriptPath, "utf8");
const eol = scriptText.includes("\r\n") ? "\r\n" : "\n";
const lines = scriptText.replace(/\r\n/g, "\n").split("\n");
const start = lines.indexOf(BEGIN);
const end = lines.indexOf(END);
if (start < 0 || end < start || lines.lastIndexOf(BEGIN) !== start || lines.lastIndexOf(END) !== end) {
  console.error(`apps-script/Code.gs must contain "${BEGIN}" once and "${END}" once, in that order.`);
  process.exit(1);
}
const next = [...lines.slice(0, start), ...app.block.split("\n"), ...lines.slice(end + 1)].join(eol);
writeFileSync(scriptPath, next);
const check = compareShared(readFileSync(appPath, "utf8"), next);
if (check.problems.length > 0) {
  console.error(check.problems.join("\n"));
  process.exit(1);
}
console.log(`Copied ${check.lines} lines of payment rules into apps-script/Code.gs.`);
