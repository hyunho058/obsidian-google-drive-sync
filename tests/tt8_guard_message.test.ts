/**
 * Acceptance tests for R8 (specs/case-insensitive-paths/spec.md): the deletion
 * guard's stop message names the missing files and gives advice that works
 * (D9), `report.vanished` holds the full list, and the console gets it once.
 */
import { SyncEngine } from "../src/sync/engine";
import { SyncIndex } from "../src/sync/state";
import { test, eq, assert, run } from "./harness";
import { BASE_OPTS, fakeDrive, fakeVault, indexEntry, recordingLogger, remote } from "./case-fakes";

const names = (prefix: string, from: number, to: number): string[] => {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(`${prefix}${String(i).padStart(2, "0")}.md`);
  return out;
};

const content = (p: string): string => `body of ${p}`;

/** The vault files for `paths`, plus the preamble's `.obsidian/app.json`. */
const vaultFiles = (paths: string[]): Record<string, string> => {
  const out: Record<string, string> = { ".obsidian/app.json": "{}" };
  for (const p of paths) out[p] = content(p);
  return out;
};

const idOf = (p: string): string => `id-${p}`;

const indexOf = (paths: string[]): SyncIndex => {
  const out: SyncIndex = {};
  for (const p of paths) out[p] = indexEntry(idOf(p), content(p));
  return out;
};

const driveOf = (paths: string[]) => fakeDrive(paths.map((p) => remote(p, idOf(p), content(p))));

test("R8.1 a local stop names three sorted paths, the remainder, and restore/delete advice", async () => {
  const all = names("n", 0, 14);
  const vault = fakeVault(vaultFiles(names("n", 12, 14)), { caseInsensitive: true });
  const drive = driveOf(all);
  const log = recordingLogger();
  const engine = new SyncEngine(vault.adapter, drive.drive, log);

  const { report } = await engine.run(indexOf(all), { ...BASE_OPTS });

  const msg = report.aborted ?? "";
  assert(report.aborted !== undefined, "report.aborted should be set");
  for (const part of [
    "12 of 15 tracked files disappeared locally, for example n00.md, n01.md, n02.md and 9 more.",
    "Reset sync state",
    "copies them back from Google Drive",
    "delete them in Google Drive too",
  ]) {
    assert(msg.includes(part), `report.aborted should contain ${JSON.stringify(part)}\n     actual ${JSON.stringify(msg)}`);
  }

  const gone = names("n", 0, 11);
  eq((report as { vanished?: string[] }).vanished, gone, "report.vanished");

  const listing = log.warns.filter((w) => gone.every((p) => w.includes(p)));
  eq(listing.length, 1, `warn calls containing all 12 paths (warns: ${JSON.stringify(log.warns)})`);
});

test("R8.2 a Drive-side stop points at the vault", async () => {
  const all = names("n", 0, 14);
  const vault = fakeVault(vaultFiles(all), { caseInsensitive: true });
  const drive = driveOf(names("n", 12, 14));
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const { report } = await engine.run(indexOf(all), { ...BASE_OPTS });

  const msg = report.aborted ?? "";
  assert(report.aborted !== undefined, "report.aborted should be set");
  for (const part of [
    "disappeared in Google Drive",
    "copies them back from this vault",
    "delete them from this vault too",
  ]) {
    assert(msg.includes(part), `report.aborted should contain ${JSON.stringify(part)}\n     actual ${JSON.stringify(msg)}`);
  }
});

test("R8.3 the smallest possible stop (11 of 11) still lists three examples and the remainder", async () => {
  const all = names("m", 0, 10);
  const vault = fakeVault(vaultFiles([]), { caseInsensitive: true });
  const drive = driveOf(all);
  const engine = new SyncEngine(vault.adapter, drive.drive, recordingLogger());

  const { report } = await engine.run(indexOf(all), { ...BASE_OPTS });

  const msg = report.aborted ?? "";
  const part = "for example m00.md, m01.md, m02.md and 8 more.";
  assert(msg.includes(part), `report.aborted should contain ${JSON.stringify(part)}\n     actual ${JSON.stringify(msg)}`);
});

void run();
