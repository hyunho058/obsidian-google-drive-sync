# Spec: case-insensitive-paths

## Meta
- **Created**: 2026-12-05
- **Type**: dev
- **Status**: implemented and verified (Parallel Subagent, 4 waves; loop passed after 2 iterations, 2026-12-06)
- **Approved by**: user (asked to fix the README lead in D12/T4 and run agent-orchestrate)
- **Approved at**: 2026-12-05
- **Mode**: unattended
- **Branch**: fix/case-insensitive-paths

## Goal
(Request, translated from Korean.)

Why it happened:
- macOS treats `IELTS` and `Ielts` as the same folder, but the plugin treats names that differ only in case as different files.
- So about 150 files in the `IELTS` folder were recorded under two names, `IELTS/…` and `Ielts/…`. The index grew to 301 entries (150 × 2 + 1).
- On the next sync the vault scan only sees the real folder name, `IELTS/…`, so the 150 entries recorded as `Ielts/…` were counted as "disappeared" and the deletion guard stopped the sync.
- Reset did not fix it for the same reason: the first sync after a reset records both names again, and the sync after that stops again.

What that user does (manual workaround, not code): check the Drive folder for a duplicate `IELTS` folder or duplicate files and merge them; rename the Drive folder to `IELTS`; Reset sync state → Sync; Sync again and expect "already up to date".

Plugin-side problem: the code catches two Drive names that differ only in case, but never checks a vault name against a Drive name that differs only in case. Fix it on a branch with a PR:
- When a vault name and a Drive name differ only in case, treat them as the same file (most important).
- When the sync stops, show which files disappeared.
- Don't count excluded files as disappeared.
- Correct the "if this was intentional, run Reset" message.

## Non-goals
- The affected user's manual clean-up of their own Drive folder (the four steps above). The plugin does not merge, rename or delete Drive folders on its own.
- Reporting or merging two Drive files with the *exact same* name in the same folder (Drive allows it). They are not named in the report; only which one the engine tracks becomes deterministic (D4).
- Renaming files or folders in Drive or in the vault to make their case agree.
- Releasing: version bump in `manifest.json` / `versions.json` / `package.json`, tagging, GitHub release. The deliverable is the branch and a PR (project rule since 2026-10-05).
- Fixing the 7 pre-existing `tests/tt9_docs.test.ts` failures caused by the README rewrite in #6 (headings the test looks for no longer exist). They are unrelated to this change.
- Any change to sign-in, the credential store, the setup token or OAuth scope.

## Confirmed Goal
On branch `fix/case-insensitive-paths`, change the sync engine of the Obsidian "Vault Sync for Google Drive" plugin so that a vault path and a Drive path that differ only in letter case are one file:

1. **Case-insensitive pairing between vault and Drive (most important).** When the vault has `IELTS/a.md` and Drive has `Ielts/a.md`, one sync compares them as one file, records it under one index key (the vault's spelling), and does not create a second copy on either side. A Drive file whose folder exists in the vault under another case is downloaded into the vault's existing folder and recorded under the vault spelling. A new vault file uploaded into a folder that exists in Drive under another case goes into that existing Drive folder instead of a new folder with the vault's case. (inferred: the request names only the pairing; the folder-creation path in `DriveClient.ensureFolder` is the code that would otherwise create the duplicate `IELTS` folder the user was told to look for.)
2. **Self-healing for indexes already doubled by the bug.** An index that already holds both `IELTS/x` and `Ielts/x` collapses to one entry on the next sync instead of tripping the deletion guard again, so an affected user who only upgrades the plugin gets a working sync without Reset. (inferred: without this, every user already hit by the bug stays stuck until they Reset.)
3. **Name the disappeared files when the deletion guard stops a sync.** The stop message says which side and how many, and names some of the paths; the full list goes to the developer console.
4. **Excluded paths do not count as disappeared.** Index entries whose path now matches an exclude rule are left out of the deletion-guard count, so adding an exclude rule for a big folder does not stop the sync.
5. **Correct the guard's advice.** "Reset sync state" re-compares by content and copies files back from the other side, so it never applies a deletion. The message and the README's troubleshooting row both say that Reset brings the files back, and that to keep a deletion you delete the files on the other side too and then Reset. This works whatever the share of files. The README also mentions temporarily raising the Deletion guard limit under Advanced as a shortcut for smaller deletions; the slider's maximum of 90 % rules it out as the general advice (D9). (inferred: the README row repeats the same wrong advice.)

Done when:
- `npm run check` typechecks, and every test file except `tests/tt9_docs.test.ts` passes; `tt9_docs` fails on exactly the same 7 pre-existing cases and no new ones.
- A new engine test reproduces the reported case — vault `IELTS/…` (≥ 12 files), Drive `Ielts/…`, empty index — and shows: the first sync records each file once under `IELTS/…` and uploads/downloads nothing for identical files; a second sync with the resulting index does not abort and reports "already up to date".
- A new engine test feeds a doubled index (`IELTS/x` and `Ielts/x` for each file) and shows the sync does not abort and leaves one entry per file.
- The guard's stop message names paths, and no `src/` or `README.md` text still advises Reset as the way to accept deletions.

## Research
- Index (`SyncIndex`) is a flat `Record<path, {id, md5, size, mtime}>`, persisted in `settings.index` (data.json). Keys are vault-relative canonical (NFC) paths, case-sensitive. (`src/sync/state.ts:6-14`, `src/main.ts:487`)
- `SyncEngine.scanLocal` walks `adapter.list` recursively and records only files, keyed by `canonical(path)`; folders it walks are not returned. Excluded files and folders are skipped. (`src/sync/engine.ts:80-103`)
- `SyncEngine.run` builds `local` and `remote` maps keyed by exact path; the union of `local`, `remote` and index keys is reconciled one path at a time. Nothing pairs a local path with a remote path that differs only in case. (`src/sync/engine.ts:123-205`)
- Drive-side case collisions are already detected: two remote files whose `collisionKey` (canonical + `toLowerCase()`) match but whose paths differ → the later one is skipped with `"(case collision with …)"`. Exact duplicate paths are not flagged (`prior !== r.path`). (`src/sync/engine.ts:136-149`, `src/util/paths.ts:25-32`)
- Mechanism of the reported bug, from the code: empty index, local `IELTS/a.md`, remote `Ielts/a.md` → `IELTS/a.md` is local-only with no base → `upload`; `Ielts/a.md` is remote-only with no base → `download`, which on APFS writes into the existing `IELTS` folder. Both keys enter `next`. Next scan sees only `IELTS/…` → every `Ielts/…` entry counts as `vanishedLocal` → guard aborts. (`src/sync/engine.ts:239-261`, `:321-365`, `:173-191`)
- Deletion guard: counts index entries missing locally / remotely, skipping `held` (rejected or Google-native) paths; limit = `max(10, floor(indexed × deletionGuardRatio))`; on trip it sets `report.aborted` to `"N of M tracked files disappeared {locally|in Google Drive}. Sync stopped without changing anything. If this was intentional, run "Reset sync state" and sync again."` and returns the unchanged index. Excluded paths are not skipped in the count. (`src/sync/engine.ts:169-191`)
- An excluded index entry today reaches `reconcile` with neither side present and is dropped (`!L && !R → delete next[path]`) — only if the guard did not trip first. (`src/sync/engine.ts:164-167`, `:232-236`)
- `main.ts` shows `report.aborted` as a 15 s `Notice`, keeps the old index and sets status "Drive: stopped". (`src/main.ts:480-485`)
- Reset sync state clears `settings.index` and `changeToken`; its own dialog already says it "re-compares every file … by content. Nothing is deleted." — i.e. Reset cannot apply a deletion; a file missing on one side is copied back from the other. (`src/main.ts:293-307`, `src/ui/settings-tab.ts:613-621`)
- The Deletion guard setting is a slider 5–90 % under Advanced, stored as `deletionGuardRatio` (default 0.2). (`src/ui/settings-tab.ts:585-600`, `src/settings.ts:56,98`)
- `PathFilter` glob rules compile with the `i` flag, so exclusion is already case-insensitive. (`src/util/paths.ts:93-131`)
- Drive folder resolution: `DriveClient.ensureFolder` looks up `folderIds` by exact canonical path, else `resolveChild` queries Drive with `name='<segment>'` and creates the folder when nothing comes back. After `listTree`, `folderIds` holds every folder of the tree keyed by its Drive spelling. A vault folder `IELTS` against Drive `Ielts` misses the cache; whether Drive's `name =` query matches case-insensitively is not established in this repo. (`src/drive/client.ts:251-289`, `:428`)
- `DriveClient.upload` with a `fileId` updates in place and never resolves folders; without one it resolves the parent via `ensureFolder(folderChain(path))`. (`src/drive/client.ts:500-513`)
- `download` builds the folder chain with `adapter.exists` / `adapter.mkdir` per segment, then `writeBinary(path)`. (`src/sync/engine.ts:341-354`)
- `Logger.warn` always prints to the console; `debug` only when verbose. (`src/util/log.ts:3-17`)
- README "How your notes stay safe" describes the 20 % guard; the Troubleshooting row "Sync stopped with a deletion warning" tells users to click Reset if they meant to delete; "Things it can't do" says `Note.md` and `note.md` can't both exist. (`README.md:148-151`, Troubleshooting row `:185`, `Note.md` bullet `:172-173`)
- Tests: `npm run check` = `tsc --noEmit --skipLibCheck && node tests/run.mjs`; each `tests/*.test.ts` is bundled with esbuild and run in its own process with a tiny `test/eq/assert/run` harness (`tests/harness.ts`) and an `obsidian` stub (`tests/obsidian-stub.ts`, `Platform.isWin = false`). (`package.json:9-11`, `tests/run.mjs`)
- Engine tests use an in-memory `fakeAdapter(files)` (case-sensitive `Map`) and a `fakeDrive(files, rejected)` whose `listTree` returns a fixed listing. (`tests/engine.test.ts:15-63`)
- Baseline on this branch (2026-12-05): typecheck passes; 14 of 15 test files pass; `tests/tt9_docs.test.ts` fails 7 cases (R9.2 ×2, R9.3 ×4, R0.3) because README headings changed in #6.

## Decisions

Complexity: Complex (4 signals) — external API (Google Drive); concurrency (`listTree` walks folders concurrently, so listing order is not stable; the engine reconciles in a worker pool); two sides that must agree (vault ↔ Drive, plus other devices through Drive); a multi-stage pipeline whose step order matters (align → pick kept Drive file → merge index → guard → reconcile). The persisted index shape is a borderline fifth. Checkpoints added after the L2 review: segment-wise alignment of Drive-only children (D2), tie-breaks under unstable listing order (D2, D4), the order of steps (D14), and what the guard counts (D8, D9). Brownfield: implementation checkpoints resolve from existing patterns. Unattended: every answer below comes from the request (`resolved`), the code (`resolved`, assumed: true), or the agent's choice (`assumed`). No checkpoint is fenced (no auth, secrets, schema, payment); see D11 for why index re-keying is not treated as a data-loss migration.

### D1: The vault's spelling is the one key for a file
- **Status**: assumed
- **Rationale**: Paths that differ only in case pair through `collisionKey` (canonical NFC + `toLowerCase()`, `src/util/paths.ts:30`). The index key, the path written to disk and the path in the report use the **vault's** spelling, because `scanLocal` reports the vault's spelling and the deletion guard compares index keys with it — any other choice reproduces the bug. When the vault has no file or folder for that key, the Drive spelling is used. Rejected: lower-casing every key (rewrites every existing index key and would write lower-case folder names to disk); the Drive spelling (does not match what the vault scan returns on the next sync).

### D2: Pairing works per path segment, folders included
- **Status**: resolved (request: "IELTS 폴더 … Ielts/…" is a folder-level mismatch)
- **Rationale**: Applies only when the vault's file system is case-insensitive (D10); otherwise `align` returns its input unchanged. A new pure module `src/sync/case-align.ts` exports `class CaseAligner`. It records **segment names per parent and per kind**: for every aligned parent path, the spellings of each child segment, grouped by the segment's lower-cased NFC form, kept apart as vault spellings and Drive spellings. It is built from the vault's file and folder paths (registered exactly as scanned), then from the Drive folder paths (`listing.folders` keys, so empty Drive folders count) and Drive file paths, in sorted order; each Drive path is registered segment by segment under its already-aligned parent. Kinds are kept apart: the last segment of a file path is matched only against file spellings, and every other segment only against folder spellings, so a vault folder `notes` never pairs with a Drive file `Notes`. `align(path, kind)` (`kind` is `"file"` or `"folder"` and applies to the last segment) walks the segments from the root; for each segment it looks only at the children of the parent aligned so far that have the matching kind:
  - exactly one vault spelling for that segment's key → use it;
  - two or more vault spellings (a case-sensitive file system such as Linux/Android can hold `Note.md` and `note.md`) → keep the segment exactly as given;
  - no vault spelling → the Drive spelling; when Drive has several, the first in sorted (code-unit) order;
  - neither → keep the segment as given.
  Alignment continues under the chosen parent in every case, including below a segment kept as given. So with only the vault folder `IELTS` and a Drive file `Ielts/new.md`, `align("Ielts/new.md", "file")` is `IELTS/new.md`: the parent comes from the vault and the file name from Drive. Rejected: pairing whole paths by `collisionKey` (a Drive-only file under a differently cased folder keeps the Drive folder spelling, and the next scan reports it under the vault spelling); taking the first-listed Drive spelling (`listTree` order varies between runs).

### D3: `scanLocal` also reports the vault's folders
- **Status**: assumed
- **Rationale**: The folder spellings are needed for D2 even when a folder holds no file the Drive side shares. `scanLocal(filter)` returns `{ files: Map<string, LocalEntry>, folders: Set<string> }` (excluded folders are not walked or returned, as today). `run` is its only caller (`grep scanLocal`). Rejected: deriving folders from file paths only (misses empty vault folders, which a Drive download would then re-create in another case on case-sensitive systems).

### D4: Drive entries are aligned before the existing case-collision check
- **Status**: assumed
- **Rationale**: In `run`, every remote entry's path is replaced by `aligner.align(r.path, "file")` before it enters the `remote` map. The exclude filter is tested on the aligned path, before grouping. Every group of two or more Drive files that share an aligned path, exact duplicates included, gets one kept file by the rules below. A **case collision** is a group whose members have different original paths; it replaces today's `collisionKey`-only test. Members whose original path is the same as the kept file's (exact duplicates) are not put in the report (non-goal), but each drop is written to the console with `log.warn("duplicate Drive file ignored:", path, id)` so a note that comes back after a delete can be traced. The difference is that the kept one no longer depends on listing order. A vault with two spellings keeps both as separate paths (D2), so on a case-sensitive file system `Note.md` and `note.md` in Drive both sync instead of one being skipped. On a case-insensitive vault the skipped copy's path is still occupied by the kept copy, so the path never reads as deleted in Drive. The file kept is decided in this order, with no dependence on listing order:
  1. the id of the index entry whose key already equals the aligned path, if that id belongs to a member of the group;
  2. otherwise the id of another index entry that aligns to that path and belongs to a member of the group, taking the first by sorted key;
  3. otherwise the Drive file whose original path equals the aligned path, taking the lowest id when several do (exact duplicates);
  4. otherwise the lowest id.
  "Lowest id" means first in code-unit (`<`) order, not `localeCompare`.
  Every other member whose original path differs from the kept one's is reported in `skipped` as `"<original Drive path> (case collision with <kept original Drive path>)"`, once per distinct original path. Two Drive files with the exact same original path are not reported (non-goal). The kept one follows rules 1–4, which is a change from today's "last listed wins" (`engine.ts:148`), and each drop is logged. Rejected: keeping the newest `modifiedTime`. Swapping which Drive file is tracked makes that file read as a remote change. If the vault copy also changed since the last sync, the result is a conflict copy, and on alternating runs, as one device or another writes, it would repeat. Edits a not-yet-upgraded device keeps writing to the other spelling stay visible as the reported collision (Known Gaps). Also rejected: first in listing order (unstable, since `listTree` walks folders concurrently).

### D5: Held paths are aligned the same way
- **Status**: assumed
- **Rationale**: `rejected` and `unsupported` paths (held: never counted, never reconciled) go through the same aligner before the `held` check. An `unsupported` path is aligned with kind `"file"`. A `rejected` path is aligned twice: with `"file"` for the exact held entry, and with `"folder"` for the held prefix that covers everything under a refused folder. Otherwise an index entry stored under the vault spelling would not match a held Drive path that differs in case, and it would count as deleted. Rejected names are unsafe paths and normally align to themselves; aligning them costs nothing.

### D6: The index is re-keyed to aligned paths at the start of every run
- **Status**: resolved (request item 1 + Confirmed Goal 2)
- **Rationale**: Before the deletion guard, each index key is replaced by `aligner.align(key, "file")` (index keys are not registered in the aligner; they only look up). When several keys land on one path, one entry survives, chosen by these rules in turn, each applied only to the candidates the previous one left: (1) entries whose `id` equals the kept remote's id (D4); (2) the entry whose key already equals the aligned path; (3) the first in code-unit sorted key order. A rule that matches no candidate leaves the set as it was. The guard, the reconcile loop and the returned `next` index all use the re-keyed index. This is what heals a 301-entry doubled index without Reset. On an abort the **original** index is returned unchanged, as today ("Sync stopped without changing anything"). Rejected: a one-time migration of `settings.index` in `main.ts` (fixes only the indexes present at upgrade, not the ones a later case mismatch would double).

### D7: Drive folder resolution matches known folders case-insensitively
- **Status**: assumed
- **Rationale**: Gated by the same probe result as pairing (D10): `DriveClient.upload` gains an optional `foldCase?: boolean` (default `false`), which it forwards to `ensureFolder(dirPath, foldCase = false)`. The engine passes the probe result, and other callers keep exact lookup. With `foldCase` on, in `DriveClient.ensureFolder`, before `resolveChild` queries or creates a folder for a prefix, look in `folderIds` for that exact prefix and then for a key whose `collisionKey` equals the prefix's key. If several match, the exact spelling wins, then the first in sorted order. After `listTree` (which every sync runs before any upload) `folderIds` holds every Drive folder, so a vault folder `IELTS` reuses the Drive folder `Ielts` and no `IELTS` folder is created. Rejected: listing all children of the parent on every miss and comparing in lower case (an extra request per folder; the cache is already complete); passing the Drive spelling from the engine into `upload` (changes the upload API and duplicates the folder mapping).

### D8: Excluded index entries are not counted by the deletion guard
- **Status**: resolved (request item 3)
- **Rationale**: The guard skips index paths for which `filter.excludes(p)` is true, the same way it skips held paths. The guard's denominator `indexed` is the number of entries in the **merged** index (D6) minus excluded and held entries; the limit `max(10, floor(indexed × deletionGuardRatio))` and the message's "of {indexed}" both use it. For a doubled 301-entry index healed to 151 entries with none excluded or held, `indexed` is 151. Those entries then reach `reconcile` with neither side present and are dropped (`!L && !R`), which is today's behaviour once the guard lets the sync through. Dropping is safe: if the rule is removed later, a file present on both sides with no base is compared by content (identical → re-indexed, different → conflict copy), and a file on one side only is copied to the other, never deleted. Rejected: keeping excluded entries in the index forever (it grows without bound and keeps a stale base for months).

### D9: The guard's stop message names files and gives the right advice
- **Status**: resolved (request items 2 and 4); wording assumed
- **Rationale**: The guard keeps a sorted list of the paths that vanished on the side it reports. `SyncReport` gains `vanished?: string[]` (that full list). `report.aborted` becomes, in one string, for side "locally":
  `{count} of {indexed} tracked files disappeared locally, for example {p1}, {p2}, {p3}{ and N more}. Sync stopped without changing anything. To get them back, run "Reset sync state": it copies them back from Google Drive. If you deleted them on purpose, delete them in Google Drive too, then run "Reset sync state".`
  For side "in Google Drive", the same text with "from this vault" / "delete them from this vault too". It shows at most 3 example paths (fewer if fewer vanished); the ` and N more` part appears only when more remain. The advice always works. Once a file is gone from both sides, Reset leaves nothing to restore, whatever the share of files. Raising the Deletion guard slider would not, because its maximum is 90 % (`src/ui/settings-tab.ts:585-600`), and the README mentions it only as a shortcut for smaller deletions. The engine also writes the full list to the console with `log.warn`, once per stop. `main.ts` keeps showing `report.aborted` as a 15 s Notice, unchanged. Rejected: listing every path in the Notice (150 paths do not fit); a modal (more UI for a rare stop); "raise Deletion guard" as the only advice (fails above 90 %); keeping the old "if intentional, run Reset" advice (Reset restores the files instead of deleting them, per its own dialog `src/main.ts:296-299`).

### D10: Pairing is on only when the vault's file system is case-insensitive
- **Status**: assumed (revised after the second and third L2 reviews)
- **Rationale**: On a case-sensitive file system `IELTS` and `Ielts` really are two folders, the reported bug cannot happen, and pairing would be wrong. For example, a user deletes `note.md` while keeping `Note.md`, pairing merges the two, and the deletion never reaches Drive. So each run makes one read-only probe before the vault scan is used. `EngineOptions` gains `caseProbePath?: string`, and `main.ts` passes `this.app.vault.configDir` (e.g. `.obsidian`). That folder exists in every vault, so the answer does not change from run to run. The engine calls `adapter.exists(swapCase(caseProbePath))` without the `sensitive` flag (`DataAdapter.exists(normalizedPath, sensitive?)`, obsidian.d.ts:2013-2020). `true` → case-insensitive → pairing on. `false` → case-sensitive → pairing off: `CaseAligner` is the identity, `foldCase` is false for uploads (D7), and Drive files that differ only in case are separate paths that both sync. When `caseProbePath` is missing or has no cased letter, pairing is **off** (exact paths, today's vault↔Drive behaviour). Keeping it off avoids a run where pairing is on followed by runs where it is off, which would make files read as deleted. If `exists` throws, the error propagates out of `run` before anything is changed, and `main.ts` reports it as it reports any sync failure. Side effect on case-insensitive vaults, documented in the README: changing only the case of a name no longer syncs as delete + re-create, and the other side keeps its spelling. Rejected: no probe, with pairing everywhere (the deletion case above); probing a scanned file (an empty vault has none, so the answer can change between the first and second sync: the L2 review traced a guard trip from this); a probe that writes a temp file; guessing from `Platform` (iOS APFS is case-sensitive by default while macOS is not, and external drives vary).

### D11: No new deletion path; index re-keying is not a data-loss migration
- **Status**: assumed
- **Rationale**: The only actions that remove user files stay `deleteLocal` / `deleteRemote`, with their existing conditions (one side missing and the other side's md5 equal to the base). Re-keying changes which index entry is the base for a path, never adds a delete. The worst outcome of picking the wrong base among two entries for the same file is a re-upload or a conflict copy. Tests assert that the reported scenarios trash nothing on either side. Rejected: treating this as fenced work: it is a runtime normalization of sync metadata, not a schema change or a data-loss migration. The index format (`Record<path, IndexEntry>`) is unchanged.

### D12: README is updated where it describes this behaviour
- **Status**: assumed
- **Rationale**: Troubleshooting row "Sync stopped with a deletion warning": the message now names some of the files; to get them back, run Reset sync state; if you deleted them on purpose, delete them on the other side too and then run Reset sync state (or, for smaller deletions, raise Deletion guard under Advanced, sync, and set it back). "Things it can't do": the `Note.md`/`note.md` bullet's bold lead ("**`Note.md` and `note.md` can't both exist.**") is rewritten to apply only to file systems that ignore case, e.g. "**On a Mac, `Note.md` and `note.md` are the same name.**". Its two existing sentences ("Macs and iPhones treat them as the same name. If both are in Drive, one is skipped and you're told about it.") are rewritten. Only a file system that ignores case (a Mac's default) treats the two names as one and skips one Drive copy; a case-sensitive device keeps both. The bullet also says a vault name and a Drive name that differ only in case are treated as one file (the vault's spelling is kept), and that changing only the case of a name doesn't sync. The same bullet tells users to update the plugin on every device, because a device still on an older version keeps recording both spellings. The README change adds no `drive.file` wording (tt9 R0.3). Rejected: a new README section (the existing bullet and row are where users look).

### D14: Order of steps in `SyncEngine.run`
- **Status**: assumed
- **Rationale**: The L2 review found D4 and D6 depend on each other; this order removes the cycle:
  1. run the case probe (D10), scan the vault (`files`, `folders`), and list Drive;
  2. build the `CaseAligner` (identity when the probe says case-sensitive; otherwise vault first, then Drive folders and files, sorted);
  3. align every Drive file path and the held (`rejected`, `unsupported`) paths;
  4. align every index key without merging, giving each aligned path its candidate index entries;
  5. pick the kept Drive file per aligned path (D4), using those candidates;
  6. merge the index candidates into one entry per path (D6);
  7. deletion guard over the merged index, skipping excluded and held paths (D8, D9);
  8. reconcile over the union of aligned vault, Drive and merged-index paths.
  On an abort at step 7 the original, unmerged index is returned.

### D13: Tests sit at public boundaries, with a case-insensitive fake vault
- **Status**: assumed
- **Rationale**: New test files only, one per requirement, named `tests/tt{n}_*.test.ts` so `tests/run.mjs` picks them up. They use the existing harness and share fakes from a new non-test helper `tests/case-fakes.ts`. The runner collects only `*.test.ts`, so the helper itself is not run. Boundaries: `CaseAligner.align` (pure), `SyncEngine.run` (with a fake `DataAdapter` that stores paths case-insensitively and keeps the first spelling, like APFS, and a fake `DriveClient` that records `upload`/`download`/`trash` calls and returns a fixed `listTree`), `DriveClient.ensureFolder` / `upload` with and without `foldCase` (through `setRequestUrlHandler`, as `tests/tt2_drive_client.test.ts` does), and `summarize`. The fake vault comes in two modes, case-insensitive and case-sensitive, and its `exists` answers the probe accordingly. Required edge cases: a case-sensitive vault (probe false) where nothing is paired and no folder is reused across case; a probe whose `exists` throws, so `run` rejects and nothing is uploaded, downloaded or trashed; no `caseProbePath`, so pairing is off. Existing engine tests must keep passing unchanged except where they assert the old abort wording (none do today: `grep aborted tests/` shows only `eq(report.aborted, undefined)`).

## Constraints
- A sync the guard stops changes nothing: no file is written, uploaded or trashed, and the index passed in is returned unchanged.
- No new code path deletes or trashes a file. `deleteLocal` / `deleteRemote` keep their existing conditions.
- The persisted index format (`Record<path, IndexEntry>`) does not change. Only its keys are normalized.
- Paths stay NFC-canonical. Case pairing builds on `collisionKey`; it does not replace `canonical`.
- On a case-sensitive vault file system (probe false), vault paths and Drive paths pair only when they are exactly equal; no name is rewritten.
- Two Drive files with the exact same path are not reported; the engine tracks one of them, chosen by D4's rules.
- No version bump, tag, release or push to `main`. Work stays on `fix/case-insensitive-paths` and goes to a PR.
- `npm run check` must not gain failures: the 7 pre-existing `tt9_docs` failures stay the only ones.
- No new `README.md` or `src/` line mentions `drive.file` without a historical word (tt9 R0.3). The one existing README line (206) is left as it is (Non-goal: pre-existing tt9 failures).

## Known Gaps
- Whether Google Drive's `name = '…'` query matches case-insensitively is unverified. D7 makes the design independent of it after a listing; a folder created between `listTree` and the upload by another device in a different case could still produce a second folder (pre-existing race, not widened).
- The affected user's Drive may already hold a duplicate `IELTS` folder or duplicate files from the bug. After this fix those show up as "case collision" skips each sync until the user removes them (by design: the plugin does not delete Drive data on its own). Their clean-up is the manual step in the request.
- After healing, the bug's duplicate Drive copies stay skipped as case collisions. If the user then deletes a file in the vault, its kept Drive copy is trashed. On the next sync the skipped duplicate is no longer a collision, so it is downloaded as a new file. The deleted note comes back until the user removes the duplicates from Drive (the manual clean-up step in the request).
- A device that has not upgraded keeps recording both spellings in its own index, and its uploads can keep creating Drive duplicates. Upgraded devices then see those as case collisions every sync. The README asks users to upgrade every device (D12); the plugin cannot enforce it.
- How the iOS/Android (Capacitor) adapter answers `exists` without `sensitive` on a case-swapped path is unverified. If it always answers exactly, the probe reads case-sensitive and pairing stays off there. That is the correct result for case-sensitive iOS APFS, but would be wrong on a case-insensitive mobile file system.
- The third L2 review returned NEEDS_FIX (issues: D7 not gated by the probe; the probe's answer could change from run to run; behaviour when `exists` throws; Deletion-guard advice above 90 %; silent exact-duplicate drops; missing tests). All were fixed in D4, D7, D9, D10, D12 and D13 with no fourth L2 review (2-retry limit). The fresh Spec Review at L4 checks them.
- Manual check on a real Mac vault with a Drive folder differing in case is left to the user; automated tests use fakes.

## Requirements

Engine GWTs (R2, R4–R8) share these defaults unless a Given says otherwise. The fake vault also holds `.obsidian/app.json`. The options are `exclude: [".obsidian/"]` (a Given that names `exclude` adds to it), `caseProbePath: ".obsidian"`, `deletionGuardRatio: 0.2`, `concurrency: 4`, `maxFileBytes: 1e9`, `deviceName: "test"`. "Case-insensitive fake vault" means a fake `DataAdapter` that looks paths up case-insensitively, keeps the first spelling written, and whose `exists` also matches folders implied by file paths, so `exists(".OBSIDIAN")` is `true` whenever `.obsidian/app.json` is present. "Case-sensitive" means exact lookups. Both come from `tests/case-fakes.ts`.

### R0: A vault and a Drive folder whose names differ only in case sync without doubling or stopping — D1, D6, D9, D10, D11, D12, D13

#### R0.1: The project check passes with no new failures
- **Behavior**: `npm run check` typechecks, and its only failures are the 7 pre-existing `tt9_docs` cases
- **Given**: the branch with all tasks done
- **When**: `npm run check` is run
- **Then**: `tsc` exits 0; every test file except `tests/tt9_docs.test.ts` reports `0 failed`; `tt9_docs` fails on exactly R9.2 "hasn't verified", R9.2 shared-folder heading, R9.3 ×4 and R0.3, and nothing else

#### R0.2: No source text advises Reset to accept deletions
- **Behavior**: the old "If this was intentional, run Reset" advice is gone from code and docs
- **Given**: the branch with all tasks done
- **When**: `grep -rn "If this was intentional" src README.md` is run
- **Then**: it prints nothing

### R1: `CaseAligner` maps paths onto one spelling per name — D1, D2, D10

#### R1.1: A Drive path under a differently cased vault folder takes the vault spelling
- **Behavior**: vault folder `IELTS` + Drive file `Ielts/a.md` → `IELTS/a.md`
- **Given**: a case-insensitive `CaseAligner` built from vault files `["IELTS/a.md"]`, vault folders `["IELTS"]`, Drive folders `["Ielts"]`, Drive files `["Ielts/a.md"]`
- **When**: `align("Ielts/a.md", "file")` is called
- **Then**: it returns `"IELTS/a.md"`

#### R1.2: A Drive-only file keeps its own name under the vault's folder spelling
- **Behavior**: vault folder `IELTS` only + Drive file `Ielts/New.md` → `IELTS/New.md`
- **Given**: a case-insensitive `CaseAligner` built from vault folders `["IELTS"]`, no vault files, Drive files `["Ielts/New.md"]`
- **When**: `align("Ielts/New.md", "file")` is called
- **Then**: it returns `"IELTS/New.md"`

#### R1.3: Two vault spellings of one name are left as given
- **Behavior**: vault files `Note.md` and `note.md` both exist → each aligns to itself
- **Given**: a case-insensitive `CaseAligner` built from vault files `["Note.md", "note.md"]` and Drive files `["NOTE.md"]`
- **When**: `align("note.md", "file")`, `align("Note.md", "file")` and `align("NOTE.md", "file")` are called
- **Then**: they return `"note.md"`, `"Note.md"` and `"NOTE.md"`

#### R1.4: Files and folders never pair with each other
- **Behavior**: vault folder `notes` does not capture Drive file `Notes`
- **Given**: a case-insensitive `CaseAligner` built from vault folders `["notes"]` and Drive files `["Notes"]`
- **When**: `align("Notes", "file")` and `align("NOTES/x.md", "file")` are called
- **Then**: they return `"Notes"` and `"notes/x.md"`

#### R1.5: Without a vault spelling, the first Drive spelling in sorted order wins
- **Behavior**: Drive folders `Ielts` and `IELTS`, no vault folder → both align to `IELTS`
- **Given**: a case-insensitive `CaseAligner` with no vault paths, Drive folders `["Ielts", "IELTS"]` and Drive files `["Ielts/a.md", "IELTS/b.md"]` (given in that order)
- **When**: `align("Ielts/a.md", "file")` and `align("IELTS/b.md", "file")` are called
- **Then**: they return `"IELTS/a.md"` and `"IELTS/b.md"`

#### R1.6: A case-sensitive aligner is the identity
- **Behavior**: pairing off → every path is returned unchanged
- **Given**: a `CaseAligner` constructed as case-sensitive from the inputs of R1.1
- **When**: `align("Ielts/a.md", "file")` is called
- **Then**: it returns `"Ielts/a.md"`

### R2: One sync pairs a vault folder with a Drive folder that differs only in case — D1, D2, D3, D11, D14

#### R2.1: First sync of identical files records each file once under the vault spelling
- **Behavior**: empty index, vault `IELTS/f0..f11.md`, Drive `Ielts/f0..f11.md` with the same bytes → 12 index entries, no transfers
- **Given**: a case-insensitive fake vault with `IELTS/f0.md` … `IELTS/f11.md`, a fake Drive listing `Ielts/f0.md` … `Ielts/f11.md` with matching md5, an empty index, `caseProbePath: ".obsidian"`
- **When**: `SyncEngine.run(index, opts)` is called
- **Then**: `report.aborted` is undefined; uploaded, downloaded, deletedLocal and deletedRemote are 0; nothing is trashed on either side; the returned index has exactly the 12 keys `IELTS/f0.md` … `IELTS/f11.md`, each with the Drive file's id

#### R2.2: The next sync is a no-op
- **Behavior**: re-running with the index from R2.1 reports "already up to date"
- **Given**: the same vault and Drive as R2.1 and the index R2.1 returned
- **When**: `SyncEngine.run` is called again
- **Then**: `report.aborted` is undefined and `summarize(report)` is `"Sync: already up to date"`

#### R2.3: A Drive-only file under the differently cased folder downloads into the vault's folder
- **Behavior**: Drive `Ielts/new.md`, vault folder `IELTS` → written to `IELTS/new.md`
- **Given**: a case-insensitive fake vault with `IELTS/a.md`, a fake Drive listing `Ielts/a.md` (same md5) and `Ielts/new.md`, the index `{ "IELTS/a.md": … }`
- **When**: `SyncEngine.run` is called
- **Then**: the fake vault received `writeBinary("IELTS/new.md", …)`; `report.downloaded` is 1; the returned index has keys `IELTS/a.md` and `IELTS/new.md` only

#### R2.4: A vault-only file is uploaded under its vault path with folder case folding on
- **Behavior**: vault `IELTS/new2.md` → `drive.upload({ path: "IELTS/new2.md", foldCase: true, … })`
- **Given**: a case-insensitive fake vault with `IELTS/a.md` and `IELTS/new2.md`, a fake Drive listing `Ielts/a.md` (same md5), the index `{ "IELTS/a.md": … }`
- **When**: `SyncEngine.run` is called
- **Then**: the fake Drive recorded exactly one `upload` call, with `path` `"IELTS/new2.md"` and `foldCase` `true`; the returned index has key `IELTS/new2.md`

#### R2.5: Different content on both sides with no base yields a conflict copy under the vault spelling
- **Behavior**: empty index, `IELTS/a.md` ≠ `Ielts/a.md` → one conflict copy, no `Ielts/` key
- **Given**: a case-insensitive fake vault with `IELTS/a.md` ("mine"), a fake Drive listing `Ielts/a.md` with a different md5 and download bytes "theirs", an empty index
- **When**: `SyncEngine.run` is called
- **Then**: `report.conflicts` has one path starting with `IELTS/a (conflict `; no key of the returned index starts with `Ielts/`; nothing is trashed

### R3: Drive folder resolution reuses a folder that differs only in case — D7

#### R3.1: With `foldCase`, a cached folder of another case is reused
- **Behavior**: after `listTree` found `Ielts`, `ensureFolder("IELTS", true)` returns its id without a create
- **Given**: a `DriveClient` whose `listTree` returned folder `Ielts` (id `F1`) under the root
- **When**: `ensureFolder("IELTS", true)` is called
- **Then**: it returns `"F1"` and no `POST` to `/files` was made after the listing

#### R3.2: Without `foldCase`, resolution stays exact
- **Behavior**: `ensureFolder("IELTS")` queries Drive for `IELTS` as today
- **Given**: the same client state as R3.1, and a request handler that answers the name query with no files and the create with id `F2`
- **When**: `ensureFolder("IELTS")` is called
- **Then**: one query whose `q` contains `name='IELTS'` and one folder-create `POST` are made, and it returns `"F2"`

#### R3.3: The exact spelling wins when several cases are cached
- **Behavior**: cached `Ielts` (F1) and `IELTS` (F3) → `ensureFolder("IELTS", true)` is F3
- **Given**: a `DriveClient` whose `listTree` returned folders `Ielts` (F1) and `IELTS` (F3)
- **When**: `ensureFolder("IELTS", true)` and `ensureFolder("ielts", true)` are called
- **Then**: they return `"F3"` and `"F3"` (`IELTS` sorts before `Ielts`), with no create request

#### R3.4: `upload` forwards `foldCase` to folder resolution
- **Behavior**: `upload({ path: "IELTS/n.md", foldCase: true, … })` lands in `Ielts`
- **Given**: the client state of R3.1 and a request handler that accepts a multipart upload
- **When**: `upload({ path: "IELTS/n.md", data, mime: "text/markdown", foldCase: true })` is called
- **Then**: the upload request's metadata has `parents: ["F1"]` and no folder-create `POST` was made

### R4: Pairing is on only when the vault's file system is case-insensitive — D10

#### R4.1: A case-sensitive vault keeps exact paths
- **Behavior**: probe false → `IELTS/a.md` and `Ielts/b.md` stay separate, uploads use `foldCase: false`
- **Given**: a case-sensitive fake vault with `.obsidian/app.json` and `IELTS/a.md`, a fake Drive listing `Ielts/b.md`, an empty index, `caseProbePath: ".obsidian"`
- **When**: `SyncEngine.run` is called
- **Then**: `IELTS/a.md` is uploaded with `foldCase` `false`; `Ielts/b.md` is written with `writeBinary("Ielts/b.md", …)`; the returned index has keys `IELTS/a.md` and `Ielts/b.md`

#### R4.2: A failing probe stops the run before any change
- **Behavior**: `exists` throws → `run` rejects, nothing transferred
- **Given**: a fake vault whose `exists` throws, a fake Drive listing one remote-only file, an empty index, `caseProbePath: ".obsidian"`
- **When**: `SyncEngine.run` is called
- **Then**: the promise rejects; the fake Drive recorded no `upload`, `download` or `trash` call; the fake vault recorded no write or trash

#### R4.3: Without a probe path, pairing is off
- **Behavior**: no `caseProbePath` → exact paths even on a case-insensitive fake vault
- **Given**: a case-insensitive fake vault with `IELTS/a.md`, a fake Drive listing `Ielts/b.md`, an empty index, no `caseProbePath`
- **When**: `SyncEngine.run` is called
- **Then**: the returned index has keys `IELTS/a.md` and `Ielts/b.md`, and `IELTS/a.md` was uploaded with `foldCase` `false`

#### R4.4: The plugin passes the vault's config folder as the probe path (manual)
- **Behavior**: `main.ts` sets `caseProbePath` to `this.app.vault.configDir`
- **Given**: `src/main.ts` on the branch
- **When**: the `engine.run(…)` options object in `syncNow` is read
- **Then**: it contains `caseProbePath: this.app.vault.configDir`

### R5: Drive files that land on one path keep one deterministic copy — D4, D5

#### R5.1: A case collision keeps the file the index tracks
- **Behavior**: Drive `Ielts/x.md` (id A) and `IELTS/x.md` (id B), index `IELTS/x.md` → id B → B kept, A reported
- **Given**: a case-insensitive fake vault with `IELTS/x.md`, a fake Drive listing `Ielts/x.md` (id `A`) then `IELTS/x.md` (id `B`), both with the vault's md5, the index `{ "IELTS/x.md": { id: "B", … } }`
- **When**: `SyncEngine.run` is called, once with that listing order and once with it reversed
- **Then**: both times the returned index entry `IELTS/x.md` has id `B`, and `report.skipped` contains `"Ielts/x.md (case collision with IELTS/x.md)"`

#### R5.2: Without an index match, the original spelling equal to the aligned path wins, then the lowest id
- **Behavior**: no index → the Drive file already named like the vault wins; otherwise the lowest id
- **Given**: a case-insensitive fake vault with `IELTS/x.md` and `Docs/y.md`, a fake Drive listing `Ielts/x.md` (id `A`), `IELTS/x.md` (id `B`), `docs/y.md` (id `D2`), `DOCS/y.md` (id `D1`), all md5s equal to the vault's, an empty index
- **When**: `SyncEngine.run` is called
- **Then**: the returned index has `IELTS/x.md` → id `B` and `Docs/y.md` → id `D1`

#### R5.3: Exact duplicates are resolved without the listing order and logged, not reported
- **Behavior**: two Drive files `Ielts/a.md` (ids `P`, `Q`), index tracks `Q` → `Q` kept in either order
- **Given**: a case-insensitive fake vault with `IELTS/a.md`, a fake Drive listing two files at `Ielts/a.md` with ids `P` and `Q` and the vault's md5, the index `{ "IELTS/a.md": { id: "Q", … } }`, a logger that records `warn` calls
- **When**: `SyncEngine.run` is called with both listing orders
- **Then**: both times the index entry keeps id `Q`; `report.skipped` has no entry naming `Ielts/a.md`; a `warn` call contains `duplicate Drive file ignored`

#### R5.4: A held Drive path that differs only in case keeps its index entry
- **Behavior**: Google-native `Ielts/doc` with index key `IELTS/doc` → not counted, entry kept
- **Given**: a case-insensitive fake vault with `IELTS/a.md` and folder `IELTS`, a fake Drive listing `Ielts/a.md` and `unsupported: ["Ielts/doc"]`, an index with `IELTS/a.md` and `IELTS/doc`
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` is undefined; the returned index still contains `IELTS/doc` unchanged; nothing is trashed

#### R5.5: Exact duplicates with no index entry keep the lowest id
- **Behavior**: two Drive files `a.md` (ids `Z9`, `A1`), empty index → `A1` in either listing order
- **Given**: a case-insensitive fake vault with `a.md`, a fake Drive listing two files at `a.md` with ids `Z9` and `A1` and the vault's md5, an empty index
- **When**: `SyncEngine.run` is called with both listing orders
- **Then**: both times the returned index entry `a.md` has id `A1`, and nothing is uploaded, downloaded or trashed

### R6: An index doubled by the old bug heals on the next sync — D6, D14

#### R6.1: A doubled index collapses to one entry per file without a guard stop
- **Behavior**: 2×12 entries (`IELTS/…` and `Ielts/…`) → 12 entries, not aborted
- **Given**: a case-insensitive fake vault with `IELTS/f0.md` … `IELTS/f11.md`, a fake Drive listing `Ielts/f0.md` … `Ielts/f11.md` (ids `r0`…`r11`, same md5s), an index holding both `IELTS/fi.md` (id `u{i}`) and `Ielts/fi.md` (id `r{i}`) for each i
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` is undefined; nothing is uploaded, downloaded or trashed; the returned index has exactly the 12 keys `IELTS/fi.md`, each with id `r{i}`

#### R6.2: An aborted run returns the original index untouched
- **Behavior**: doubled index + 12 files gone from the vault → abort, index object unchanged
- **Given**: the Drive and index of R6.1 and a case-insensitive fake vault holding only `.obsidian/app.json`
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` is set; the returned index deep-equals the index passed in (24 keys); nothing is uploaded, downloaded or trashed

### R7: The deletion guard ignores excluded paths and counts the merged index — D8

#### R7.1: Excluding a tracked folder does not stop the sync
- **Behavior**: 20 tracked `Archive/` files newly excluded → not aborted, entries dropped
- **Given**: a fake vault and Drive that both hold `Archive/a0.md` … `Archive/a19.md` and `keep.md`, an index tracking all 21, `exclude: ["Archive/"]`
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` is undefined; nothing is trashed on either side; the returned index has only `keep.md`

#### R7.2: The guard's denominator is the merged index minus excluded entries
- **Behavior**: the doubled index of R6.1 plus 5 excluded entries, 11 vault files gone → message says "of 12"
- **Given**: the Drive and doubled index of R6.1 plus index entries `Archive/b0.md` … `Archive/b4.md`, `exclude: ["Archive/"]`, `deletionGuardRatio: 0.2`, and a case-insensitive fake vault holding only `.obsidian/app.json` and `IELTS/f0.md`
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` starts with `"11 of 12 tracked files disappeared locally"`

### R8: The guard's stop message names the missing files and gives advice that works — D9

#### R8.1: A local stop names three paths, the remainder, and the right advice
- **Behavior**: 12 of 15 gone locally → three sorted examples, "and 9 more", restore/delete advice
- **Given**: a fake Drive and index tracking `n00.md` … `n14.md`, a fake vault holding only `n12.md` … `n14.md`, a logger that records `warn` calls
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` contains `"12 of 15 tracked files disappeared locally, for example n00.md, n01.md, n02.md and 9 more."`, `"Reset sync state"`, `"copies them back from Google Drive"` and `"delete them in Google Drive too"`; `report.vanished` is `["n00.md", …, "n11.md"]`; one `warn` call contains all 12 paths

#### R8.2: A Drive-side stop points at the vault
- **Behavior**: files gone in Drive → "in Google Drive", "from this vault"
- **Given**: a fake vault and index tracking `n00.md` … `n14.md`, a fake Drive listing only `n12.md` … `n14.md`
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` contains `"disappeared in Google Drive"`, `"copies them back from this vault"` and `"delete them from this vault too"`

#### R8.3: The smallest possible stop still lists three examples and the remainder
- **Behavior**: 11 of 11 gone (the smallest count the guard's floor of 10 allows) → three examples and "and 8 more"
- **Given**: a fake Drive and index tracking `m00.md` … `m10.md`, an empty fake vault
- **When**: `SyncEngine.run` is called
- **Then**: `report.aborted` contains `"for example m00.md, m01.md, m02.md and 8 more."`

### R9: The README describes the new behaviour — D12

#### R9.1: The troubleshooting row gives advice that works
- **Behavior**: "Sync stopped with a deletion warning" row says Reset restores and deleting on the other side accepts
- **Given**: `README.md` on the branch
- **When**: `npm test` runs the new README test, which reads `README.md`
- **Then**: the table row starting `| Sync stopped with a deletion warning` contains "Reset sync state", contains "other side" and does not contain "If you really meant to delete them, click **Reset**"

#### R9.2: The case-insensitivity limit is documented
- **Behavior**: the `Note.md`/`note.md` bullet explains vault↔Drive pairing, case-only renames, and upgrading every device
- **Given**: `README.md` on the branch
- **When**: `npm test` runs the new README test, which reads the `## Things it can't do` section
- **Then**: that section matches `/differ only in case/i`, `/same file/i`, `/(changing|change) only the case/i` and `/every device/i`, does not contain `Macs and iPhones treat them as the same name` or `` `Note.md` and `note.md` can't both exist ``, and the number of `README.md` lines containing `drive.file` is no greater than 1 (its count on `main`: line 206, the pre-existing tt9 R0.3 failure)

## Tasks

### T0: Shared test fakes for case handling [infra]
- **Fulfills**: R0
- **Depends on**: (none)
- **Files**: `tests/case-fakes.ts` (new; not a `*.test.ts`, so the runner does not run it)
- **Work**: Export `fakeVault(files: Record<string,string>, { caseInsensitive: boolean, existsThrows?: boolean })`. It returns a `DataAdapter` stand-in with `list`, `stat`, `exists(path, sensitive?)`, `readBinary`, `writeBinary`, `mkdir`, `trashLocal`. Folders are implied by file paths. Case-insensitive mode looks paths up by lower-cased key and keeps the first spelling written, and `exists` matches folders implied by file paths. The vault also records `writes` and `trashed`. Export `fakeDrive(files: RemoteEntry[], opts?: { rejected?, unsupported?, folders?, bytes?: Record<id,string> })`. It returns a `DriveClient` stand-in whose `listTree` returns the fixed listing, whose `download(id)` returns the given bytes, and which records `uploads` (the full options object, including `foldCase`), `downloads` and `trashed`. Its `upload` returns `{ id: "new-<n>", md5Checksum: md5(data) }`. Export `recordingLogger()`, a `Logger` whose `warn` calls are captured. Export a `remote(path, id, content)` helper that builds a `RemoteEntry` with the content's md5 and size.

### TT1: acceptance tests for R1's GWTs
- **Fulfills**: R1 (tests)
- **Depends on**: T0
- **Files**: `tests/tt1_case_align.test.ts` (new)

### TT2: acceptance tests for R2's GWTs
- **Fulfills**: R2 (tests)
- **Depends on**: T0
- **Files**: `tests/tt2_case_engine_pairing.test.ts` (new)

### TT3: acceptance tests for R3's GWTs
- **Fulfills**: R3 (tests)
- **Depends on**: T0
- **Files**: `tests/tt3_case_drive_folders.test.ts` (new; drives `DriveClient` through `setRequestUrlHandler` from `tests/obsidian-stub.ts`, as `tests/tt2_drive_client.test.ts` does)

### TT4: acceptance tests for R4's GWTs
- **Fulfills**: R4 (tests)
- **Depends on**: T0
- **Files**: `tests/tt4_case_probe.test.ts` (new; R4.4 is manual and has no test)

### TT5: acceptance tests for R5's GWTs
- **Fulfills**: R5 (tests)
- **Depends on**: T0
- **Files**: `tests/tt5_case_collisions.test.ts` (new)

### TT6: acceptance tests for R6's GWTs
- **Fulfills**: R6 (tests)
- **Depends on**: T0
- **Files**: `tests/tt6_case_index_heal.test.ts` (new)

### TT7: acceptance tests for R7's GWTs
- **Fulfills**: R7 (tests)
- **Depends on**: T0
- **Files**: `tests/tt7_guard_excludes.test.ts` (new)

### TT8: acceptance tests for R8's GWTs
- **Fulfills**: R8 (tests)
- **Depends on**: T0
- **Files**: `tests/tt8_guard_message.test.ts` (new)

### TT9: acceptance tests for R9's GWTs
- **Fulfills**: R9 (tests)
- **Depends on**: T0
- **Files**: `tests/tt9_case_readme.test.ts` (new)

### T1: `CaseAligner` module [vertical]
- **Fulfills**: R1
- **Depends on**: TT1  ← parallel with T2, T4
- **Files**: `src/sync/case-align.ts` (new)
- **Work**: Implement D2 and D10's identity mode. Constructor: `new CaseAligner({ caseInsensitive, vaultFiles, vaultFolders, driveFolders, driveFiles })`. It registers segment spellings per aligned parent and per kind: vault spellings as given, Drive spellings segment by segment under the already-aligned parent, in sorted order. `align(path: string, kind: "file" | "folder"): string` follows D2's four rules, comparing segments by `nfc(seg).toLowerCase()` and taking the first Drive spelling in code-unit sorted order. Pure: imports only from `src/util/paths.ts`.

### T2: Case-folding Drive folder resolution [vertical]
- **Fulfills**: R3
- **Depends on**: TT3  ← parallel with T1, T4
- **Files**: `src/drive/client.ts`
- **Work**: D7. `ensureFolder(dirPath, foldCase = false)`. When `foldCase` is on, each prefix is first looked up exactly in `folderIds`, then among the `folderIds` keys with the same `collisionKey`, preferring the exact spelling and then the first in sorted order; `resolveChild` runs only when neither matches. `upload` accepts `foldCase?: boolean` and forwards it. No change when `foldCase` is false or absent.

### T3: Engine pairing, probe, healing, guard and message [vertical]
- **Fulfills**: R0, R2, R4, R5, R6, R7, R8
- **Depends on**: T1, T2, TT2, TT4, TT5, TT6, TT7, TT8
- **Files**: `src/sync/engine.ts`, `src/main.ts`
- **Work**: Follow D14's order in `SyncEngine.run`:
  - `EngineOptions.caseProbePath?` and the probe (D10), with a `swapCase` helper local to the engine. A probe error propagates.
  - `scanLocal` returns `{ files, folders }` (D3).
  - Build a `CaseAligner` from the scan, `listing.folders` keys and the listing files.
  - Align remote paths, then held paths (D5: `unsupported` as file; `rejected` as file and folder prefix).
  - Group Drive files by aligned path and pick the kept file by D4's four rules. Collisions go to `skipped` as `"<orig> (case collision with <kept orig>)"`, and exact duplicates to `log.warn("duplicate Drive file ignored:", path, id)`. This replaces the old `collisionKey` block.
  - Re-key and merge the index (D6).
  - Guard over the merged index, skipping excluded and held paths, with `indexed` = the counted entries (D8). On a trip, set `report.vanished`, write the D9 message text exactly, `log.warn` the full list, and return the **original** index.
  - Reconcile over the aligned paths. `upload` passes `foldCase: <probe result>` to `drive.upload`.
  - `SyncReport.vanished?: string[]`.
  - In `src/main.ts` `syncNow`, add `caseProbePath: this.app.vault.configDir` to the `engine.run` options.
  - Existing tests in `tests/engine.test.ts`, `tests/tt7_engine_edges.test.ts` and `tests/shared-folder-guards.test.ts` must keep passing unchanged. Their fakes pass no `caseProbePath`, so pairing is off for them.

### T4: README updates [vertical]
- **Fulfills**: R9, R0
- **Depends on**: TT9  ← parallel with T1, T2
- **Files**: `README.md`
- **Work**: D12.
  - Rewrite the Troubleshooting row "Sync stopped with a deletion warning": the message names some files; Reset sync state brings them back; to keep the deletion, delete them on the other side too, then Reset (or, for smaller deletions, raise Deletion guard under Advanced, sync, set it back).
  - Extend the `Note.md`/`note.md` bullet in "Things it can't do":
    - a vault name and a Drive name that differ only in case are treated as the same file, and the vault's spelling is kept;
    - changing only the case of a name doesn't sync;
    - update the plugin on every device.
  - Rewrite the bullet's bold lead "**`Note.md` and `note.md` can't both exist.**" so it applies only to file systems that ignore case, e.g. "**On a Mac, `Note.md` and `note.md` are the same name.**" (D12).
  - Rewrite the bullet's two existing sentences ("Macs and iPhones treat them as the same name. If both are in Drive, one is skipped and you're told about it.") per D12: only a file system that ignores case (a Mac's default) treats them as one name and skips one Drive copy, and a case-sensitive device keeps both.
  - "How your notes stay safe" needs no change: its 20 % / Advanced text stays correct.
  - Do not add `drive.file` wording, and leave the `tt9_docs` headings situation as it is (Non-goal).

## External Dependencies

### Pre-work
- (none) — `npm ci` has already been run in this worktree.

### Post-work
- Open a PR from `fix/case-insensitive-paths` to `main` (project rule; no direct push to `main`, tag only after merge). Pushing is left to the person: unattended runs never push.
- Manual check on a Mac: a vault folder `IELTS` with the Drive folder renamed to `Ielts` should sync twice, the second time reporting "already up to date".
- Manual check on iPhone: the probe's answer on the mobile adapter (Known Gaps).
- Release (version bump, tag, GitHub release) after merge, as a separate step.

## Spec Review
- **Verdict**: NEEDS_FIX
- **Reviews**: 3 + fix confirmation
- **Fixed**:
  - [Consistency] R9.2 / Constraints — "no README line mentions `drive.file`" contradicted the pre-existing tt9 R0.3 failure (README.md:206); now "no new line", count ≤ 1
  - [Consistency] Confirmed Goal 5 — aligned with D9: the message gives "delete on the other side, then Reset"; the slider hint is README-only
  - [Readiness] D4 rule 3 — lowest id among several exact duplicates; added R5.5
  - [L2 re-check] D4/D6 — code-unit id order; exclude filter on aligned path; each collision reported once; D6 tie-break chain; why `modifiedTime` was rejected
  - [Testability] R7.2 — Given now includes `.obsidian/app.json` so the probe answers true; preamble matches T0's fake `exists`
  - [Grounding] Research — README line references corrected (`:185`, `:172-173`)
  - [Consistency] D12/T4/R9.2 — rewrite the "Macs and iPhones treat them as the same name…" sentences; R9.2 forbids the old text
  - [Readiness] T4 — "How your notes stay safe" needs no change
- **Fixed after the fix confirmation (by the user's request)**:
  - [unresolved → fixed] D12 / T4 / R9.2 — the bold lead is now rewritten as well, and R9.2 forbids the old lead text
- **Open**: (none)
- **Previously open**:
  - [unresolved] D12 / T4 (README.md:172) — the bullet's bold lead "**`Note.md` and `note.md` can't both exist.**" is not rewritten, so after T4 it still claims this everywhere, contradicting D4/D10 and the new "a case-sensitive device keeps both" sentence. Fix: have D12/T4 also rewrite the lead (limit it to file systems that ignore case, such as a Mac's default) and add the old lead to R9.2's forbidden text.
