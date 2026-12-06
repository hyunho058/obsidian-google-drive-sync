/**
 * TT9 (case-insensitive-paths): acceptance tests for R9 — the README
 * describes the new deletion-guard advice and the case-insensitivity limit.
 *
 * Reads README.md from disk; the runner runs the bundle with the repo root as
 * the working directory (same as tests/tt9_docs.test.ts).
 */
import * as fs from "fs";
import * as path from "path";
import { test, assert, run } from "./harness";

const ROOT = process.cwd();
const README_PATH = path.join(ROOT, "README.md");

function readme(): string {
  return fs.readFileSync(README_PATH, "utf8");
}

/** Collapses runs of whitespace (including line wraps) into one space. */
function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** The body of the `## Things it can't do` section, up to the next `#`/`##` heading. */
function thingsItCantDo(): string {
  const lines = readme().split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Things it can['’]t do\s*$/.test(l));
  assert(start >= 0, "README has no '## Things it can't do' section");
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return flat(lines.slice(start + 1, end).join("\n"));
}

function deletionWarningRow(): string {
  const row = readme()
    .split(/\r?\n/)
    .find((l) => l.startsWith("| Sync stopped with a deletion warning"));
  assert(row, "README has no table row starting `| Sync stopped with a deletion warning`");
  return row as string;
}

// ── R9.1 ────────────────────────────────────────────────────────────────────

test("R9.1 deletion-warning row contains \"Reset sync state\"", () => {
  const row = deletionWarningRow();
  assert(row.includes("Reset sync state"), `row does not contain "Reset sync state":\n     ${row}`);
});

test("R9.1 deletion-warning row contains \"other side\"", () => {
  const row = deletionWarningRow();
  assert(row.includes("other side"), `row does not contain "other side":\n     ${row}`);
});

test("R9.1 deletion-warning row drops the old \"click **Reset**\" advice", () => {
  const row = deletionWarningRow();
  assert(
    !row.includes("If you really meant to delete them, click **Reset**"),
    `row still contains "If you really meant to delete them, click **Reset**":\n     ${row}`,
  );
});

// ── R9.2 ────────────────────────────────────────────────────────────────────

test("R9.2 Things it can't do matches /differ only in case/i", () => {
  assert(/differ only in case/i.test(thingsItCantDo()), "section does not match /differ only in case/i");
});

test("R9.2 Things it can't do matches /same file/i", () => {
  assert(/same file/i.test(thingsItCantDo()), "section does not match /same file/i");
});

test("R9.2 Things it can't do matches /(changing|change) only the case/i", () => {
  assert(
    /(changing|change) only the case/i.test(thingsItCantDo()),
    "section does not match /(changing|change) only the case/i",
  );
});

test("R9.2 Things it can't do matches /every device/i", () => {
  assert(/every device/i.test(thingsItCantDo()), "section does not match /every device/i");
});

test("R9.2 Things it can't do no longer says \"Macs and iPhones treat them as the same name\"", () => {
  assert(
    !thingsItCantDo().includes("Macs and iPhones treat them as the same name"),
    "section still contains \"Macs and iPhones treat them as the same name\"",
  );
});

test("R9.2 Things it can't do no longer says \"`Note.md` and `note.md` can't both exist\"", () => {
  assert(
    !thingsItCantDo().includes("`Note.md` and `note.md` can't both exist"),
    "section still contains \"`Note.md` and `note.md` can't both exist\"",
  );
});

test("R9.2 README has at most 1 line containing drive.file", () => {
  const hits = readme()
    .split(/\r?\n/)
    .map((l, i) => [i + 1, l] as const)
    .filter(([, l]) => l.includes("drive.file"));
  assert(
    hits.length <= 1,
    `README has ${hits.length} lines containing drive.file (max 1):\n     ${hits
      .map(([n, l]) => `README.md:${n}: ${l.trim()}`)
      .join("\n     ")}`,
  );
});

void run();
