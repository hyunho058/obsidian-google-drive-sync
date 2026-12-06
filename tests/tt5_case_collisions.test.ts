/**
 * TT5 — acceptance tests for R5 (spec: specs/case-insensitive-paths/spec.md):
 * Drive files that land on one path keep one deterministic copy (D4), and held
 * paths are aligned the same way (D5).
 */
import { RemoteEntry } from "../src/drive/types";
import { SyncEngine } from "../src/sync/engine";
import { SyncIndex } from "../src/sync/state";
import { test, eq, assert, run } from "./harness";
import { BASE_OPTS, fakeDrive, fakeVault, indexEntry, recordingLogger, remote } from "./case-fakes";

const APP_JSON = { ".obsidian/app.json": "{}" };

async function sync(
  vaultFiles: Record<string, string>,
  listing: RemoteEntry[],
  index: SyncIndex,
  driveOpts: { unsupported?: string[] } = {},
) {
  const vault = fakeVault({ ...APP_JSON, ...vaultFiles }, { caseInsensitive: true });
  const drive = fakeDrive(listing, driveOpts);
  const log = recordingLogger();
  const engine = new SyncEngine(vault.adapter, drive.drive, log);
  const { report, index: next } = await engine.run(index, { ...BASE_OPTS });
  return { report, next, vault, drive, log };
}

// ------------------------------------------------------------------ R5.1

test("R5.1 a case collision keeps the file the index tracks, in either listing order", async () => {
  const content = "x";
  const listing = [remote("Ielts/x.md", "A", content), remote("IELTS/x.md", "B", content)];
  for (const order of [listing, [...listing].reverse()]) {
    const label = order[0].id === "A" ? "A then B" : "B then A";
    const { report, next } = await sync({ "IELTS/x.md": content }, order, { "IELTS/x.md": indexEntry("B", content) });
    eq(next["IELTS/x.md"]?.id, "B", `${label}: index entry IELTS/x.md id`);
    assert(
      report.skipped.includes("Ielts/x.md (case collision with IELTS/x.md)"),
      `${label}: skipped should contain "Ielts/x.md (case collision with IELTS/x.md)", got ${JSON.stringify(report.skipped)}`,
    );
  }
});

// ------------------------------------------------------------------ R5.2

test("R5.2 without an index match the spelling equal to the aligned path wins, then the lowest id", async () => {
  const x = "x";
  const y = "y";
  const { next } = await sync({ "IELTS/x.md": x, "Docs/y.md": y }, [
    remote("Ielts/x.md", "A", x),
    remote("IELTS/x.md", "B", x),
    remote("docs/y.md", "D2", y),
    remote("DOCS/y.md", "D1", y),
  ], {});
  eq(next["IELTS/x.md"]?.id, "B", "index entry IELTS/x.md id");
  eq(next["Docs/y.md"]?.id, "D1", "index entry Docs/y.md id");
});

// ------------------------------------------------------------------ R5.3

test("R5.3 exact duplicates are resolved without the listing order and logged, not reported", async () => {
  const content = "a";
  const listing = [remote("Ielts/a.md", "P", content), remote("Ielts/a.md", "Q", content)];
  for (const order of [listing, [...listing].reverse()]) {
    const label = order[0].id === "P" ? "P then Q" : "Q then P";
    const { report, next, log } = await sync({ "IELTS/a.md": content }, order, { "IELTS/a.md": indexEntry("Q", content) });
    eq(next["IELTS/a.md"]?.id, "Q", `${label}: index entry IELTS/a.md id`);
    eq(
      report.skipped.filter((s) => s.includes("Ielts/a.md")),
      [],
      `${label}: skipped entries naming Ielts/a.md`,
    );
    assert(
      log.warns.some((w) => w.includes("duplicate Drive file ignored")),
      `${label}: a warn should contain "duplicate Drive file ignored", got ${JSON.stringify(log.warns)}`,
    );
  }
});

// ------------------------------------------------------------------ R5.4

test("R5.4 a held Drive path that differs only in case keeps its index entry", async () => {
  const a = "a";
  const docEntry = indexEntry("doc-id", "google doc");
  const index: SyncIndex = { "IELTS/a.md": indexEntry("a-id", a), "IELTS/doc": docEntry };
  const { report, next, vault, drive } = await sync({ "IELTS/a.md": a }, [remote("Ielts/a.md", "a-id", a)], index, {
    unsupported: ["Ielts/doc"],
  });
  eq(report.aborted, undefined, "report.aborted");
  eq(next["IELTS/doc"], docEntry, "index entry IELTS/doc");
  eq(vault.trashed, [], "vault trashed");
  eq(drive.trashed, [], "drive trashed");
});

// ------------------------------------------------------------------ R5.5

test("R5.5 exact duplicates with no index entry keep the lowest id, in either listing order", async () => {
  const content = "a";
  const listing = [remote("a.md", "Z9", content), remote("a.md", "A1", content)];
  for (const order of [listing, [...listing].reverse()]) {
    const label = order[0].id === "Z9" ? "Z9 then A1" : "A1 then Z9";
    const { next, vault, drive } = await sync({ "a.md": content }, order, {});
    eq(next["a.md"]?.id, "A1", `${label}: index entry a.md id`);
    eq(drive.uploads.length, 0, `${label}: uploads`);
    eq(drive.downloads, [], `${label}: downloads`);
    eq(vault.trashed, [], `${label}: vault trashed`);
    eq(drive.trashed, [], `${label}: drive trashed`);
  }
});

void run();
