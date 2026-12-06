/**
 * TT1 — acceptance tests for R1 (spec: specs/case-insensitive-paths/spec.md;
 * decisions D1, D2, D10). `CaseAligner` is a pure module, so each case builds
 * one aligner from the Given's inputs and checks `align` against the Then.
 * No R1 sub-requirement is manual.
 */
import { CaseAligner } from "../src/sync/case-align";
import { test, eq, run } from "./harness";

type Inputs = {
  vaultFiles?: string[];
  vaultFolders?: string[];
  driveFolders?: string[];
  driveFiles?: string[];
};

function aligner(caseInsensitive: boolean, i: Inputs): CaseAligner {
  return new CaseAligner({
    caseInsensitive,
    vaultFiles: i.vaultFiles ?? [],
    vaultFolders: i.vaultFolders ?? [],
    driveFolders: i.driveFolders ?? [],
    driveFiles: i.driveFiles ?? [],
  });
}

const R1_1_INPUTS: Inputs = {
  vaultFiles: ["IELTS/a.md"],
  vaultFolders: ["IELTS"],
  driveFolders: ["Ielts"],
  driveFiles: ["Ielts/a.md"],
};

test("R1.1 a Drive path under a differently cased vault folder takes the vault spelling", () => {
  const a = aligner(true, R1_1_INPUTS);
  eq(a.align("Ielts/a.md", "file"), "IELTS/a.md", 'align("Ielts/a.md", "file")');
});

test("R1.2 a Drive-only file keeps its own name under the vault's folder spelling", () => {
  const a = aligner(true, { vaultFolders: ["IELTS"], vaultFiles: [], driveFiles: ["Ielts/New.md"] });
  eq(a.align("Ielts/New.md", "file"), "IELTS/New.md", 'align("Ielts/New.md", "file")');
});

test("R1.3 two vault spellings of one name are left as given", () => {
  const a = aligner(true, { vaultFiles: ["Note.md", "note.md"], driveFiles: ["NOTE.md"] });
  eq(a.align("note.md", "file"), "note.md", 'align("note.md", "file")');
  eq(a.align("Note.md", "file"), "Note.md", 'align("Note.md", "file")');
  eq(a.align("NOTE.md", "file"), "NOTE.md", 'align("NOTE.md", "file")');
});

test("R1.4 files and folders never pair with each other", () => {
  const a = aligner(true, { vaultFolders: ["notes"], driveFiles: ["Notes"] });
  eq(a.align("Notes", "file"), "Notes", 'align("Notes", "file")');
  eq(a.align("NOTES/x.md", "file"), "notes/x.md", 'align("NOTES/x.md", "file")');
});

test("R1.5 without a vault spelling, the first Drive spelling in sorted order wins", () => {
  const a = aligner(true, {
    driveFolders: ["Ielts", "IELTS"],
    driveFiles: ["Ielts/a.md", "IELTS/b.md"],
  });
  eq(a.align("Ielts/a.md", "file"), "IELTS/a.md", 'align("Ielts/a.md", "file")');
  eq(a.align("IELTS/b.md", "file"), "IELTS/b.md", 'align("IELTS/b.md", "file")');
});

test("R1.6 a case-sensitive aligner is the identity", () => {
  const a = aligner(false, R1_1_INPUTS);
  eq(a.align("Ielts/a.md", "file"), "Ielts/a.md", 'align("Ielts/a.md", "file")');
});

void run();
