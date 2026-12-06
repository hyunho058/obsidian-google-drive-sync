/**
 * Acceptance tests for R7 (spec: specs/case-insensitive-paths/spec.md):
 * the deletion guard ignores excluded paths and counts the merged index (D8).
 */
import { RemoteEntry } from "../src/drive/types";
import { SyncEngine } from "../src/sync/engine";
import { SyncIndex } from "../src/sync/state";
import { test, eq, assert, run } from "./harness";
import { BASE_OPTS, fakeDrive, fakeVault, indexEntry, recordingLogger, remote } from "./case-fakes";

const APP_JSON = "{}";

test("R7.1 excluding a tracked folder does not stop the sync and drops the excluded entries", async () => {
  const vaultFiles: Record<string, string> = { ".obsidian/app.json": APP_JSON };
  const driveFiles: RemoteEntry[] = [];
  const index: SyncIndex = {};
  for (let i = 0; i < 20; i++) {
    const p = `Archive/a${i}.md`;
    const content = `archive ${i}`;
    vaultFiles[p] = content;
    driveFiles.push(remote(p, `a${i}`, content));
    index[p] = indexEntry(`a${i}`, content);
  }
  vaultFiles["keep.md"] = "keep";
  driveFiles.push(remote("keep.md", "k", "keep"));
  index["keep.md"] = indexEntry("k", "keep");

  const vault = fakeVault(vaultFiles, { caseInsensitive: true });
  const drive = fakeDrive(driveFiles);
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const out = await engine.run(index, { ...BASE_OPTS, exclude: [".obsidian/", "Archive/"] });

  eq(out.report.aborted, undefined, "report.aborted");
  eq(vault.trashed, [], "vault trashed");
  eq(drive.trashed, [], "Drive trashed");
  eq(Object.keys(out.index).sort(), ["keep.md"], "returned index keys");
});

test("R7.2 the guard's denominator is the merged index minus excluded entries", async () => {
  const driveFiles: RemoteEntry[] = [];
  const index: SyncIndex = {};
  for (let i = 0; i < 12; i++) {
    const content = `ielts ${i}`;
    driveFiles.push(remote(`Ielts/f${i}.md`, `r${i}`, content));
    index[`IELTS/f${i}.md`] = indexEntry(`u${i}`, content);
    index[`Ielts/f${i}.md`] = indexEntry(`r${i}`, content);
  }
  for (let i = 0; i < 5; i++) {
    index[`Archive/b${i}.md`] = indexEntry(`b${i}`, `archive ${i}`);
  }

  const vault = fakeVault(
    { ".obsidian/app.json": APP_JSON, "IELTS/f0.md": "ielts 0" },
    { caseInsensitive: true },
  );
  const drive = fakeDrive(driveFiles);
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const out = await engine.run(index, {
    ...BASE_OPTS,
    exclude: [".obsidian/", "Archive/"],
    deletionGuardRatio: 0.2,
  });

  const aborted = out.report.aborted;
  assert(typeof aborted === "string", `report.aborted should be set, got ${JSON.stringify(aborted)}`);
  assert(
    (aborted as string).startsWith("11 of 12 tracked files disappeared locally"),
    `report.aborted should start with "11 of 12 tracked files disappeared locally", got ${JSON.stringify(aborted)}`,
  );
});

void run();
