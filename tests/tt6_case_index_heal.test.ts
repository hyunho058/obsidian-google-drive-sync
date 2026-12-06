/**
 * TT6 — acceptance tests for R6 (spec: specs/case-insensitive-paths/spec.md):
 * an index doubled by the old bug heals on the next sync (D6, D14).
 */
import { SyncEngine } from "../src/sync/engine";
import { SyncIndex } from "../src/sync/state";
import { test, eq, assert, run } from "./harness";
import { BASE_OPTS, fakeDrive, fakeVault, indexEntry, recordingLogger, remote } from "./case-fakes";

const N = 12;
const content = (i: number): string => `note ${i}`;

/** Drive listing `Ielts/f0.md` … `Ielts/f11.md`, ids `r0` … `r11`. */
function doubledDrive() {
  const files = [];
  for (let i = 0; i < N; i++) files.push(remote(`Ielts/f${i}.md`, `r${i}`, content(i)));
  return fakeDrive(files);
}

/** Both `IELTS/fi.md` (id `u{i}`) and `Ielts/fi.md` (id `r{i}`) for each i. */
function doubledIndex(): SyncIndex {
  const index: SyncIndex = {};
  for (let i = 0; i < N; i++) {
    index[`IELTS/f${i}.md`] = indexEntry(`u${i}`, content(i));
    index[`Ielts/f${i}.md`] = indexEntry(`r${i}`, content(i));
  }
  return index;
}

/** Key-order-independent form of an index, for deep equality. */
function canonicalIndex(index: SyncIndex): [string, unknown][] {
  return Object.keys(index)
    .sort()
    .map((k) => [k, index[k]]);
}

test("R6.1 a doubled index collapses to one entry per file without a guard stop", async () => {
  const files: Record<string, string> = { ".obsidian/app.json": "{}" };
  for (let i = 0; i < N; i++) files[`IELTS/f${i}.md`] = content(i);
  const vault = fakeVault(files, { caseInsensitive: true });
  const drive = doubledDrive();
  const index = doubledIndex();
  eq(Object.keys(index).length, 24, "the index passed in has 24 keys");

  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());
  const { report, index: next } = await engine.run(index, { ...BASE_OPTS });

  eq(report.aborted, undefined, "report.aborted");
  eq(report.uploaded, 0, "report.uploaded");
  eq(report.downloaded, 0, "report.downloaded");
  eq(drive.uploads.length, 0, "drive upload calls");
  eq(drive.downloads.length, 0, "drive download calls");
  eq(drive.trashed, [], "Drive files trashed");
  eq(vault.trashed, [], "vault files trashed");

  const expectedKeys: string[] = [];
  for (let i = 0; i < N; i++) expectedKeys.push(`IELTS/f${i}.md`);
  eq(Object.keys(next).sort(), expectedKeys.sort(), "returned index keys");
  for (let i = 0; i < N; i++) {
    eq(next[`IELTS/f${i}.md`]?.id, `r${i}`, `id of IELTS/f${i}.md`);
  }
});

test("R6.2 an aborted run returns the original index untouched", async () => {
  const vault = fakeVault({ ".obsidian/app.json": "{}" }, { caseInsensitive: true });
  const drive = doubledDrive();
  const index = doubledIndex();
  const before = JSON.parse(JSON.stringify(canonicalIndex(index)));

  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());
  const { report, index: next } = await engine.run(index, { ...BASE_OPTS });

  assert(typeof report.aborted === "string" && report.aborted.length > 0, "report.aborted is set");
  eq(Object.keys(next).length, 24, "returned index key count");
  eq(canonicalIndex(next), before, "returned index deep-equals the index passed in");
  eq(canonicalIndex(index), before, "the index passed in is not mutated");
  eq(report.uploaded, 0, "report.uploaded");
  eq(report.downloaded, 0, "report.downloaded");
  eq(drive.uploads.length, 0, "drive upload calls");
  eq(drive.downloads.length, 0, "drive download calls");
  eq(drive.trashed, [], "Drive files trashed");
  eq(vault.trashed, [], "vault files trashed");
});

void run();
