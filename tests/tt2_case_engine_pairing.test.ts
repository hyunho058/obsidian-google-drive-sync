/**
 * TT2 — acceptance tests for R2 (specs/case-insensitive-paths/spec.md):
 * one sync pairs a vault folder with a Drive folder that differs only in case.
 *
 * Shared engine defaults (spec › Requirements preamble): the fake vault also
 * holds `.obsidian/app.json`; options are BASE_OPTS (exclude `.obsidian/`,
 * caseProbePath `.obsidian`, deletionGuardRatio 0.2, concurrency 4,
 * maxFileBytes 1e9, deviceName "test").
 */
import { RemoteEntry } from "../src/drive/types";
import { SyncEngine, summarize } from "../src/sync/engine";
import { SyncIndex } from "../src/sync/state";
import { test, eq, assert, run } from "./harness";
import { BASE_OPTS, fakeDrive, fakeVault, indexEntry, recordingLogger, remote } from "./case-fakes";

const APP_JSON = { ".obsidian/app.json": "{}" };

/** Drive lists the `Ielts` folder too, as listTree does for every folder. */
const IELTS_FOLDER: [string, string][] = [["Ielts", "folder-ielts"]];

function twelve(): { vaultFiles: Record<string, string>; driveFiles: RemoteEntry[] } {
  const vaultFiles: Record<string, string> = { ...APP_JSON };
  const driveFiles: RemoteEntry[] = [];
  for (let i = 0; i < 12; i++) {
    vaultFiles[`IELTS/f${i}.md`] = `content ${i}`;
    driveFiles.push(remote(`Ielts/f${i}.md`, `id-${i}`, `content ${i}`));
  }
  return { vaultFiles, driveFiles };
}

// ---------------------------------------------------------------------- R2.1

test("R2.1 first sync of identical files records each file once under the vault spelling", async () => {
  const { vaultFiles, driveFiles } = twelve();
  const vault = fakeVault(vaultFiles, { caseInsensitive: true });
  const drive = fakeDrive(driveFiles, { folders: IELTS_FOLDER });
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const { report, index } = await engine.run({}, { ...BASE_OPTS });

  eq(report.aborted, undefined, "report.aborted");
  eq(report.uploaded, 0, "uploaded");
  eq(report.downloaded, 0, "downloaded");
  eq(report.deletedLocal, 0, "deletedLocal");
  eq(report.deletedRemote, 0, "deletedRemote");
  eq(vault.trashed, [], "vault trashed");
  eq(drive.trashed, [], "drive trashed");

  const expectedKeys = Array.from({ length: 12 }, (_, i) => `IELTS/f${i}.md`).sort();
  eq(Object.keys(index).sort(), expectedKeys, "index keys");
  for (let i = 0; i < 12; i++) {
    eq(index[`IELTS/f${i}.md`]?.id, `id-${i}`, `index id of IELTS/f${i}.md`);
  }
});

// ---------------------------------------------------------------------- R2.2

test("R2.2 the next sync with the index R2.1 returned is a no-op", async () => {
  const { vaultFiles, driveFiles } = twelve();
  const vault = fakeVault(vaultFiles, { caseInsensitive: true });
  const drive = fakeDrive(driveFiles, { folders: IELTS_FOLDER });
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const first = await engine.run({}, { ...BASE_OPTS });
  const { report } = await engine.run(first.index, { ...BASE_OPTS });

  eq(report.aborted, undefined, "report.aborted");
  eq(summarize(report), "Sync: already up to date", "summarize(report)");
});

// ---------------------------------------------------------------------- R2.3

test("R2.3 a Drive-only file under the differently cased folder downloads into the vault's folder", async () => {
  const vault = fakeVault({ ...APP_JSON, "IELTS/a.md": "A" }, { caseInsensitive: true });
  const drive = fakeDrive([remote("Ielts/a.md", "id-a", "A"), remote("Ielts/new.md", "id-new", "NEW")], {
    folders: IELTS_FOLDER,
    bytes: { "id-new": "NEW" },
  });
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());
  const index: SyncIndex = { "IELTS/a.md": indexEntry("id-a", "A") };

  const { report, index: next } = await engine.run(index, { ...BASE_OPTS });

  assert(
    vault.writes.includes("IELTS/new.md"),
    `vault should receive writeBinary("IELTS/new.md"); writes were ${JSON.stringify(vault.writes)}`,
  );
  eq(report.downloaded, 1, "report.downloaded");
  eq(Object.keys(next).sort(), ["IELTS/a.md", "IELTS/new.md"], "index keys");
});

// ---------------------------------------------------------------------- R2.4

test("R2.4 a vault-only file is uploaded under its vault path with folder case folding on", async () => {
  const vault = fakeVault({ ...APP_JSON, "IELTS/a.md": "A", "IELTS/new2.md": "NEW2" }, { caseInsensitive: true });
  const drive = fakeDrive([remote("Ielts/a.md", "id-a", "A")], { folders: IELTS_FOLDER });
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());
  const index: SyncIndex = { "IELTS/a.md": indexEntry("id-a", "A") };

  const { index: next } = await engine.run(index, { ...BASE_OPTS });

  eq(drive.uploads.length, 1, `upload calls (${JSON.stringify(drive.uploads.map((u) => u.path))})`);
  eq(drive.uploads[0].path, "IELTS/new2.md", "upload path");
  eq(drive.uploads[0].foldCase, true, "upload foldCase");
  assert("IELTS/new2.md" in next, `returned index should have key IELTS/new2.md; keys ${JSON.stringify(Object.keys(next))}`);
});

// ---------------------------------------------------------------------- R2.5

test("R2.5 different content on both sides with no base yields a conflict copy under the vault spelling", async () => {
  const vault = fakeVault({ ...APP_JSON, "IELTS/a.md": "mine" }, { caseInsensitive: true });
  const drive = fakeDrive([remote("Ielts/a.md", "id-a", "theirs")], {
    folders: IELTS_FOLDER,
    bytes: { "id-a": "theirs" },
  });
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const { report, index } = await engine.run({}, { ...BASE_OPTS });

  eq(report.conflicts.length, 1, `conflicts (${JSON.stringify(report.conflicts)})`);
  assert(
    report.conflicts[0].startsWith("IELTS/a (conflict "),
    `conflict path should start with "IELTS/a (conflict "; got ${JSON.stringify(report.conflicts[0])}`,
  );
  const ieltsKeys = Object.keys(index).filter((k) => k.startsWith("Ielts/"));
  eq(ieltsKeys, [], "index keys starting with Ielts/");
  eq(vault.trashed, [], "vault trashed");
  eq(drive.trashed, [], "drive trashed");
});

void run();
