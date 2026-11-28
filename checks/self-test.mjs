// file: checks/self-test.mjs
// Check: the checks themselves.
// A check that cannot fail is not a check. Before trusting a green result, this proves
// that a helper giving no answers is caught (for every helper the cases use), that a
// case naming an unknown helper is caught, and that known slop is flagged.
import { fileURLToPath } from "node:url";
import { HELPERS, runCases, canonical } from "./run-cases.mjs";
import { findSlop } from "./slop-scan.mjs";
import { compareShared, BEGIN, END } from "./shared-code.mjs";

export function selfTest() {
  const problems = [];

  const broken = Object.fromEntries(Object.keys(HELPERS).map((name) => [name, () => ({})]));
  const withBrokenHelper = runCases(broken);
  if (withBrokenHelper.total > 0 && withBrokenHelper.passed > 0) {
    problems.push(
      `a helper that returns no answers still passed ${withBrokenHelper.passed} of ${withBrokenHelper.total} cases. The case check has been weakened.`,
    );
  }
  const usedHelpers = new Set(withBrokenHelper.results.map((r) => r.helper).filter((h) => h !== null));
  for (const name of usedHelpers) {
    const stillPassed = withBrokenHelper.results.filter((r) => r.helper === name && r.passed).length;
    if (stillPassed > 0) {
      problems.push(
        `a "${name}" helper that returns no answers still passed ${stillPassed} of its cases. The case check has been weakened.`,
      );
    }
  }

  const withNoHelpers = runCases({});
  if (withNoHelpers.total > 0 && withNoHelpers.passed > 0) {
    problems.push(
      `cases naming a helper that does not exist still passed ${withNoHelpers.passed} of ${withNoHelpers.total}. The case check has been weakened.`,
    );
  }

  if (canonical({ a: [1, 2] }) === canonical({ a: [2, 1] }) || canonical(Number.NaN) === canonical(null)) {
    problems.push("the answer comparison treats different answers as equal. The case check has been weakened.");
  }

  if (findSlop("Lorem ipsum dolor sit amet").length === 0) {
    problems.push("the slop scan no longer flags filler text. The slop scan has been weakened.");
  }
  if (findSlop("Registration saved as SN 12.").length > 0) {
    problems.push("the slop scan flags ordinary text. It would cry wolf.");
  }
  const sample = `${BEGIN}\nfunction sample() {\n  return 1;\n}\n${END}\n`;
  if (compareShared(sample, sample.replace(/\n/g, "\r\n")).problems.length !== 0) {
    problems.push("the shared payment rules check rejects identical copies. It would cry wolf.");
  }
  if (compareShared(sample, sample.replace("return 1", "return 2")).problems.length === 0) {
    problems.push("the shared payment rules check no longer notices a changed rule. The check has been weakened.");
  }
  if (compareShared(sample, "function sample() {\n  return 1;\n}\n").problems.length === 0) {
    problems.push("the shared payment rules check accepts a copy without markers. The check has been weakened.");
  }
  const allPass = Object.fromEntries(Object.keys(HELPERS).map((name) => [name, () => ({ value: 1 })]));
  const noHelper = runCases(allPass, [{ name: "self-test: no helper", input: {}, expected: { value: 1 }, confirmedBy: "self-test" }]);
  if (noHelper.passed !== 0 || noHelper.problems.length === 0) {
    problems.push('a case without a "helper" field was still checked. Every case must name its helper.');
  }
  const fine = runCases(allPass, [{ name: "self-test: a right answer", helper: Object.keys(HELPERS)[0], input: {}, expected: { value: 1 }, confirmedBy: "self-test" }]);
  if (fine.passed !== 1) problems.push("a case with the right answer did not pass. The case check is broken.");
  return { problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = selfTest();
  console.log(result.problems.length === 0 ? "Self-test: the checks can still fail" : "Self-test: FAILED");
  for (const p of result.problems) console.log(`  BROKEN ${p}`);
  process.exit(result.problems.length === 0 ? 0 : 1);
}
