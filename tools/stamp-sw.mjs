// Keeps site/sw.js honest.
//   node tools/stamp-sw.mjs          writes the fingerprint of the app files into SHELL_VERSION
//   node tools/stamp-sw.mjs --check  only checks; exits 1 if the list or the fingerprint is out of date
// Every file in site/ (except sw.js) must be in the SHELL list, and every entry must exist.
// Without a new fingerprint, phones keep the old version of the app.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const site = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const swPath = join(site, "sw.js");
const TEXT = /\.(html|js|css|json|webmanifest|svg|md|txt)$/;

function filesIn(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : [relative(site, path).split(sep).join("/")];
  });
}

export function inspect() {
  const sw = readFileSync(swPath, "utf8");
  const block = sw.match(/const SHELL = \[([\s\S]*?)\];/);
  if (!block) return { problems: ["site/sw.js has no SHELL list."], fingerprint: "", current: "" };
  const listed = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const files = listed.map((p) => (p === "./" ? "index.html" : p));
  const onDisk = filesIn(site).filter((f) => f !== "sw.js");
  const problems = [];
  for (const f of onDisk) if (!files.includes(f)) problems.push(`site/${f} is not in the SHELL list of site/sw.js, so it will not work offline.`);
  for (const f of files) if (!onDisk.includes(f)) problems.push(`site/sw.js lists "${f}", but there is no such file. Installing the app would fail.`);
  const hash = createHash("sha256");
  for (const f of [...new Set(files)].filter((x) => onDisk.includes(x)).sort()) {
    let bytes = readFileSync(join(site, f));
    if (TEXT.test(f)) bytes = Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    hash.update(f + "\n").update(bytes).update("\n");
  }
  const fingerprint = hash.digest("hex").slice(0, 12);
  const current = (sw.match(/const SHELL_VERSION = "([^"]*)";/) || [])[1] || "";
  return { problems, fingerprint, current, sw };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const r = inspect();
  for (const p of r.problems) console.log("  WRONG  " + p);
  if (r.problems.length) { console.log("RESULT: site/sw.js is out of date."); process.exit(1); }
  if (r.current === r.fingerprint) { console.log(`site/sw.js is up to date (SHELL_VERSION ${r.fingerprint}).`); process.exit(0); }
  if (check) {
    console.log(`  WRONG  SHELL_VERSION is "${r.current}", the app files say "${r.fingerprint}". Run: node tools/stamp-sw.mjs`);
    console.log("RESULT: site/sw.js is out of date.");
    process.exit(1);
  }
  writeFileSync(swPath, r.sw.replace(/const SHELL_VERSION = "[^"]*";/, `const SHELL_VERSION = "${r.fingerprint}";`));
  console.log(`site/sw.js stamped: SHELL_VERSION ${r.fingerprint}.`);
}
