# Loop Contract: case-insensitive-paths

## Goal
Verify the implementation of `specs/case-insensitive-paths/spec.md` against its `## Requirements` (R0–R9 GWTs) and `## Constraints`. Implementation is already complete: start by verifying, and do not redo the work.

## Gate 1 — Pass/Fail (100% required)
| # | Check | Command | Pass when |
|---|-------|---------|-----------|
| 1 | Typecheck | `npx tsc --noEmit --skipLibCheck` | exit 0 |
| 2 | Production build | `npm run build` | exit 0 |
| 3 | Test suite | `node tests/run.mjs` | the only failing file is `tt9_docs.test.ts` (summary line `1 of 24 test files failed: tt9_docs.test.ts`) |
| 4 | Only the known `tt9_docs` failures | `node tests/run.mjs 2>&1 \| grep '  FAIL'` | exactly the 7 pre-existing cases: R9.2 "hasn't verified", R9.2 shared-folder heading, R9.3 ×4, R0.3 |
| 5 | Old Reset advice gone (R0.2) | `grep -rn "If this was intentional" src README.md` | prints nothing |
| 6 | Acceptance tests untouched | `shasum -a 256 -c /private/tmp/claude-501/s/220407078607/scratchpad/tt-hashes.txt` | every line `OK` |

Lint: the project has no lint command and no ESLint config, so there is no lint gate.

## Gate 2 — Quantitative
| Metric | Threshold |
|--------|-----------|
| Automated GWTs (R1–R9; 32 = 35 sub-requirements minus R0.1, R0.2 and the manual R4.4) with a passing test in their `tt{n}_` file | 32 / 32 |
| Failing test cases outside `tt9_docs` | 0 |
| `README.md` lines containing `drive.file` | ≤ 1 |

## Gate 3 — Qualitative (checker-scored; each item ≥ 8/10, with grounds + action)
1. **Spec fidelity, decisions.** `run()` follows D14's order. Each of these matches its decision text: D4's kept-file rules (code-unit ids, exact duplicates logged), D6's merge chain, D8's denominator, D9's message wording, and D10's probe (config folder, off by default, a throw propagates).
2. **Constraints hold.** An aborted run returns the original index and changes nothing. No new deletion path. The index format is unchanged. A case-sensitive vault (probe false) rewrites no path.
3. **Code fit and readability.** The style matches `src/sync/engine.ts` and `src/drive/client.ts` (why-comments, small helpers). There is no dead code. The `foldCase` default keeps existing callers exact.
4. **README.** The wording is plain and consistent with the rest of the README. The troubleshooting row and the `Note.md`/`note.md` bullet say what D12 requires and nothing untrue.
5. **R4.4 (manual).** `src/main.ts` `syncNow` passes `caseProbePath: this.app.vault.configDir`.

## Autonomy
Auto-fix within the loop skill's list. Never modify the acceptance-test files or `tests/case-fakes.ts` (Gate 1 #6). Never fix the pre-existing `tt9_docs` failures (spec Non-goal). No commit or push.

## Lessons

### L1 — README case statements name the device type
- cause: gate-fail
- source: human-approved
- form: gate3-item
- status: active
- check: Every README sentence about case handling names which devices it applies to (devices that ignore case vs case-sensitive devices); none reads as true on every device.
- note: Iteration 1 scored the README 7/10 because "Changing only the case of a name … doesn't sync" read as universal, but it only holds where the file system ignores case (D10).
