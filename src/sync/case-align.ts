/**
 * Case pairing between the vault and Drive.
 *
 * On a case-insensitive file system (macOS APFS by default) `IELTS/a.md` and
 * `Ielts/a.md` are one file, while Drive keeps them as two. If the engine
 * keyed them apart, the index would record both and the next vault scan, which
 * only sees the vault's spelling, would read the other as deleted. So every
 * Drive path is mapped onto one spelling per name, preferring the vault's: the
 * vault scan reports that spelling, and the index has to agree with it.
 *
 * Pairing is per segment rather than per whole path, so a Drive-only file under
 * a differently cased folder still lands in the vault's folder. Files and
 * folders are kept apart: a vault folder `notes` never captures a Drive file
 * `Notes`, which are two different things on any file system.
 *
 * On a case-sensitive file system the names really are different, so the
 * aligner is the identity.
 */

import { nfc } from "../util/paths";

export type PathKind = "file" | "folder";

export interface CaseAlignerInput {
  /** Whether the vault's file system treats names differing only in case as one. */
  caseInsensitive: boolean;
  vaultFiles: Iterable<string>;
  vaultFolders: Iterable<string>;
  /** Folder paths from the Drive listing, so empty Drive folders count too. */
  driveFolders: Iterable<string>;
  driveFiles: Iterable<string>;
}

/** The spellings seen for one name under one parent, by side. */
interface Spellings {
  vault: Set<string>;
  drive: Set<string>;
}

function segKey(seg: string): string {
  return nfc(seg).toLowerCase();
}

export class CaseAligner {
  private readonly caseInsensitive: boolean;
  /** `${kind}\0${alignedParent}` -> segment key -> spellings. */
  private readonly children = new Map<string, Map<string, Spellings>>();

  constructor(input: CaseAlignerInput) {
    this.caseInsensitive = input.caseInsensitive;
    if (!this.caseInsensitive) return;

    // The vault is registered exactly as scanned: its paths are already the
    // spellings on disk, so their parents need no aligning.
    for (const p of input.vaultFolders) this.registerVault(p, "folder");
    for (const p of input.vaultFiles) this.registerVault(p, "file");

    // Drive paths are registered under their already-aligned parent, one depth
    // at a time, so every spelling of a parent is known before its children
    // are placed. Choosing the smallest Drive spelling (rather than the first
    // seen) keeps the result independent of listing order, which `listTree`
    // does not keep stable.
    const drive: Array<{ segs: string[]; kind: PathKind }> = [];
    for (const p of [...input.driveFolders].sort()) drive.push({ segs: p.split("/"), kind: "folder" });
    for (const p of [...input.driveFiles].sort()) drive.push({ segs: p.split("/"), kind: "file" });
    const maxDepth = drive.reduce((m, d) => Math.max(m, d.segs.length), 0);
    for (let depth = 0; depth < maxDepth; depth++) {
      for (const { segs, kind } of drive) {
        if (depth >= segs.length) continue;
        const parent = depth === 0 ? "" : this.align(segs.slice(0, depth).join("/"), "folder");
        const segKind = depth === segs.length - 1 ? kind : "folder";
        this.spellings(segKind, parent, segs[depth]).drive.add(segs[depth]);
      }
    }
  }

  /**
   * The path under which `path` is tracked. `kind` applies to the last segment;
   * every earlier segment is a folder.
   */
  align(path: string, kind: PathKind): string {
    if (!this.caseInsensitive) return path;
    const segs = path.split("/");
    let parent = "";
    for (let i = 0; i < segs.length; i++) {
      const segKind = i === segs.length - 1 ? kind : "folder";
      const chosen = this.choose(segKind, parent, segs[i]);
      parent = parent === "" ? chosen : `${parent}/${chosen}`;
    }
    return parent;
  }

  private choose(kind: PathKind, parent: string, seg: string): string {
    const s = this.children.get(`${kind}\0${parent}`)?.get(segKey(seg));
    if (!s) return seg;
    if (s.vault.size === 1) return s.vault.values().next().value as string;
    // A case-sensitive vault (Linux, Android) can hold `Note.md` and `note.md`
    // side by side; picking one would merge two real files.
    if (s.vault.size > 1) return seg;
    if (s.drive.size > 0) return [...s.drive].sort()[0];
    return seg;
  }

  private registerVault(path: string, kind: PathKind): void {
    const segs = path.split("/");
    for (let i = 0; i < segs.length; i++) {
      const segKind = i === segs.length - 1 ? kind : "folder";
      this.spellings(segKind, segs.slice(0, i).join("/"), segs[i]).vault.add(segs[i]);
    }
  }

  private spellings(kind: PathKind, parent: string, seg: string): Spellings {
    const bucket = `${kind}\0${parent}`;
    let byKey = this.children.get(bucket);
    if (!byKey) {
      byKey = new Map();
      this.children.set(bucket, byKey);
    }
    const key = segKey(seg);
    let s = byKey.get(key);
    if (!s) {
      s = { vault: new Set(), drive: new Set() };
      byKey.set(key, s);
    }
    return s;
  }
}
