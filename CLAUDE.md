# Rules for working in this project

This project is a small helper for a real business. Wrong answers cost the owner money,
so "looks finished" is not the bar. "The checks pass" is the bar.

## The one rule

Nothing is done until `node checks/all.mjs` says `RESULT: all checks passed`.
Run it yourself before you say you are finished. A hook runs it too.

## How to change the helper

1. A new or changed business rule starts as a case in `cases/cases.json`, with the answer
   the business owner confirmed and who confirmed it in `confirmedBy`.
2. Run the checks and watch the new case fail.
3. Change the rule in `site/lib/` until every case passes.

## What you must not do

- Do not change an `expected` value or delete a case to make a check pass. If a case looks
  wrong, stop and ask the person. Only the business can change a right answer.
- Do not edit `cases/retired.json` or a `confirmedBy` entry yourself. Those record what a
  person in the business agreed to. Ask the person to make that change.
- Do not invent prices, rates, rules or `confirmedBy` entries. If you do not know a rule, ask.
- Do not weaken or remove a check, the hook or the pipeline to get to green.
- Do not leave filler in `site/`: no unfinished markers, no sample text, no promises of
  features that are not there.

## Where things are

- `site/` is what the customer sees. `site/lib/*.js` hold the business rules; `site/ui/` and `site/app.js` are the screens.
- `cases/cases.json` holds the real cases and their confirmed answers.
- `checks/` holds the checks. `checks/all.mjs` runs all of them: a self-test, the real cases,
  a comparison with the last saved cases, and the slop scan.
- `.claude/settings.json` wires the hook. `.github/workflows/pipeline.yml` is the pipeline.
