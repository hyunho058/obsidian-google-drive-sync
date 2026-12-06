/**
 * Acceptance tests for R4 (spec: specs/case-insensitive-paths/spec.md):
 * pairing is on only when the vault's file system is case-insensitive (D10).
 * R4.4 (main.ts passes `this.app.vault.configDir`) is manual and has no test.
 */
import { SyncEngine } from "../src/sync/engine";
import { SyncIndex } from "../src/sync/state";
import { BASE_OPTS, fakeDrive, fakeVault, recordingLogger, remote } from "./case-fakes";
import { assert, eq, rejects, run, test } from "./harness";

test("R4.1 a case-sensitive vault keeps exact paths and uploads with foldCase false", async () => {
  const vault = fakeVault(
    { ".obsidian/app.json": "{}", "IELTS/a.md": "a" },
    { caseInsensitive: false },
  );
  const fd = fakeDrive([remote("Ielts/b.md", "B1", "b")], { bytes: { B1: "b" } });
  const engine = new SyncEngine(vault.adapter, fd.drive, recordingLogger());
  const index: SyncIndex = {};

  const out = await engine.run(index, { ...BASE_OPTS, caseProbePath: ".obsidian" });

  const up = fd.uploads.find((u) => u.path === "IELTS/a.md");
  assert(up, `expected an upload of IELTS/a.md, got ${JSON.stringify(fd.uploads.map((u) => u.path))}`);
  eq(up!.foldCase, false, "foldCase of the IELTS/a.md upload");
  assert(
    vault.writes.includes("Ielts/b.md"),
    `expected writeBinary("Ielts/b.md", …), got ${JSON.stringify(vault.writes)}`,
  );
  const keys = Object.keys(out.index);
  assert(keys.includes("IELTS/a.md"), `returned index lacks IELTS/a.md: ${JSON.stringify(keys)}`);
  assert(keys.includes("Ielts/b.md"), `returned index lacks Ielts/b.md: ${JSON.stringify(keys)}`);
});

test("R4.2 a probe whose exists throws makes run reject before any change", async () => {
  const vault = fakeVault(
    { ".obsidian/app.json": "{}" },
    { caseInsensitive: true, existsThrows: true },
  );
  const fd = fakeDrive([remote("notes/r.md", "R1", "remote")], { bytes: { R1: "remote" } });
  const engine = new SyncEngine(vault.adapter, fd.drive, recordingLogger());
  const index: SyncIndex = {};

  await rejects(() => engine.run(index, { ...BASE_OPTS, caseProbePath: ".obsidian" }), "run with a throwing probe");

  eq(fd.uploads.length, 0, "Drive upload calls");
  eq(fd.downloads, [], "Drive download calls");
  eq(fd.trashed, [], "Drive trash calls");
  eq(vault.writes, [], "vault writes");
  eq(vault.trashed, [], "vault trash calls");
});

test("R4.3 without a probe path pairing is off even on a case-insensitive vault", async () => {
  const vault = fakeVault(
    { ".obsidian/app.json": "{}", "IELTS/a.md": "a" },
    { caseInsensitive: true },
  );
  const fd = fakeDrive([remote("Ielts/b.md", "B1", "b")], { bytes: { B1: "b" } });
  const engine = new SyncEngine(vault.adapter, fd.drive, recordingLogger());
  const index: SyncIndex = {};
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { caseProbePath: _omit, ...opts } = BASE_OPTS;
  assert(!("caseProbePath" in opts), "options must carry no caseProbePath");

  const out = await engine.run(index, opts);

  const keys = Object.keys(out.index);
  assert(keys.includes("IELTS/a.md"), `returned index lacks IELTS/a.md: ${JSON.stringify(keys)}`);
  assert(keys.includes("Ielts/b.md"), `returned index lacks Ielts/b.md: ${JSON.stringify(keys)}`);
  const up = fd.uploads.find((u) => u.path === "IELTS/a.md");
  assert(up, `expected an upload of IELTS/a.md, got ${JSON.stringify(fd.uploads.map((u) => u.path))}`);
  eq(up!.foldCase, false, "foldCase of the IELTS/a.md upload");
});

void run();
