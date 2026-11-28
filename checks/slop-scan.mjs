// Check: the slop scan.
// Looks through everything a customer or the business relies on (the site and
// the email script) for text that
// looks finished but is not: filler, leftovers and unfinished markers.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const MARKERS = [
  { pattern: /lorem ipsum/i, why: "filler text" },
  { pattern: /\bTODO\b/, why: "unfinished marker" },
  { pattern: /\bTBD\b/, why: "unfinished marker" },
  { pattern: /\bFIXME\b/, why: "unfinished marker" },
  { pattern: /\bXXX\b/, why: "unfinished marker" },
  { pattern: /your (text|name|company) here/i, why: "template leftover" },
  { pattern: /as an ai (language )?model/i, why: "chatbot leftover" },
  { pattern: /coming soon/i, why: "promise instead of a feature" },
  { pattern: /example\.com/i, why: "example address left in" },
];

// Returns the reasons a single line counts as slop. Empty list: the line is clean.
export function findSlop(line) {
  return MARKERS.filter((marker) => marker.pattern.test(line)).map((marker) => marker.why);
}

function filesIn(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

export function slopScan() {
  const problems = [];
  const files = filesIn(join(root, "site")).filter((f) => /\.(html|js|css|json|md|txt)$/.test(f));
  if (files.length === 0) {
    return { files: 0, problems: ["the site folder has no pages to scan. Nothing to check means nothing was checked."] };
  }
  // The email script is also something the business relies on: same rules.
  const scriptDir = join(root, "apps-script");
  if (existsSync(scriptDir)) {
    files.push(...filesIn(scriptDir).filter((f) => /\.(gs|js|json|md|txt)$/.test(f)));
  }
  for (const file of files) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const why of findSlop(line)) {
          problems.push(`${relative(root, file)} line ${i + 1}: ${why} ("${line.trim().slice(0, 60)}")`);
        }
      });
  }
  return { files: files.length, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = slopScan();
  console.log(`Slop scan: ${result.files} files read, ${result.problems.length} problems`);
  for (const p of result.problems) console.log(`  SLOP   ${p}`);
  process.exit(result.problems.length === 0 ? 0 : 1);
}
