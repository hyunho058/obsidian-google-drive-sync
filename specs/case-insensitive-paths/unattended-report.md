# Unattended report: case-insensitive-paths

- **Date**: 2026-12-05
- **Branch**: `fix/case-insensitive-paths` (nothing committed, nothing pushed)
- **Spec**: `specs/case-insensitive-paths/spec.md`
- **Outcome**: stopped before execution. No source code was changed.

## Why it stopped
The fresh-context Spec Review ran 3 times plus the scoped fix confirmation. The fix confirmation's verdict is final, and it was **NEEDS_FIX** with one open issue:

- **D12 / T4 (README.md:172)**: T4 rewrites the two sentences of the README bullet "`Note.md` and `note.md` can't both exist" but keeps its bold lead. After the change, the lead would still claim the two names can never coexist. That contradicts D4/D10: on a case-sensitive device, such as iPhone's default file system, both are kept.

This is a one-line README wording gap, not a design problem. Every other finding from the reviews was fixed in the spec (listed under `## Spec Review` › Fixed).

## What was assumed (no person answered)
- The vault's spelling is the one key for a file (D1). Pairing works segment by segment and by kind (D2).
- Pairing is on only when a probe on the config folder (`.obsidian`) says the file system ignores case (D10). Without a probe path it is off. A probe error stops the sync before any change.
- Drive files that land on one path keep one copy, chosen by fixed rules. The rules don't depend on listing order (D4).
- A doubled index heals on the next sync without Reset (D6).
- The stop message names up to 3 files plus "and N more". It gives this advice: to get the files back, run Reset sync state; to keep a deletion, delete the files on the other side too, then run Reset (D9). The README also mentions the Deletion guard slider for smaller deletions.
- Excluded paths are not counted by the guard and are dropped from the index (D8).

## What would be parked
Nothing. No task is fenced (no auth, secrets, schema or payment work).

## Baseline
`npm run check`: typecheck passes; 14 of 15 test files pass. `tests/tt9_docs.test.ts` fails 7 pre-existing cases from the README rewrite in #6. Fixing them is a non-goal.

## Next step for you
1. In `specs/case-insensitive-paths/spec.md`, edit D12 and T4 so the bullet's bold lead is also rewritten. For example: "**On a Mac, `Note.md` and `note.md` are the same name.**" Then add the old lead text to R9.2's "does not contain" list.
2. Then run the build, either:
   - interactively: `/harness-ops:agent-orchestrate Implement the approved plan in specs/case-insensitive-paths/spec.md` (approve the pattern when asked), or
   - unattended: re-run `/harness-ops:specify` with `mode: unattended` so a fresh Spec Review can pass and hand off by itself.
3. After implementation: open a PR from `fix/case-insensitive-paths` to `main`. Check on a Mac with a vault folder `IELTS` and the Drive folder `Ielts`: two syncs, and the second one says "already up to date".
