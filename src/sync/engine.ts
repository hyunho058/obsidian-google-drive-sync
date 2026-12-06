import { DataAdapter, Notice } from "obsidian";
import { AuthError } from "../auth/oauth";
import { DriveClient } from "../drive/client";
import { RemoteEntry } from "../drive/types";
import { md5 } from "../util/md5";
import { Logger, describeError } from "../util/log";
import {
  PathFilter,
  canonical,
  conflictPath,
  isSafeVaultPath,
  mimeFor,
} from "../util/paths";
import { CaseAligner } from "./case-align";
import { IndexEntry, SyncIndex } from "./state";

export interface EngineOptions {
  deviceName: string;
  exclude: string[];
  maxFileBytes: number;
  /** Abort rather than apply a deletion wave larger than this fraction of the index. */
  deletionGuardRatio: number;
  concurrency: number;
  /**
   * The Drive root the caller started this sync against. The vault scan runs
   * before the remote listing, so a folder pinned in between would otherwise
   * compare this index with a different folder and read its files as deleted.
   */
  expectedRoot?: string;
  /**
   * A folder that exists in every vault (the config dir). Asking for it in
   * swapped case tells whether the vault's file system ignores case, which
   * turns on pairing names that differ only in case (spec D10). Without it,
   * paths pair only when exactly equal.
   */
  caseProbePath?: string;
}

export interface SyncReport {
  uploaded: number;
  downloaded: number;
  deletedLocal: number;
  deletedRemote: number;
  conflicts: string[];
  skipped: string[];
  /** Remote names that could not be trusted as vault paths. */
  rejected: string[];
  errors: string[];
  aborted?: string;
  /** Every path the deletion guard found missing on the side it stopped for, sorted. */
  vanished?: string[];
}

interface LocalEntry {
  path: string;
  size: number;
  mtime: number;
}

async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      await fn(items[i]);
    }
  });
  await Promise.all(workers);
}

/**
 * `.obsidian` -> `.OBSIDIAN`. Asking the vault for the swapped spelling of a
 * folder that exists tells whether its file system ignores case, without
 * writing anything.
 */
function swapCase(s: string): string {
  return [...s].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
}

/** Lowest id in code-unit order (not `localeCompare`), so every device picks the same one. */
function lowestId(entries: RemoteEntry[]): RemoteEntry {
  return entries.reduce((a, b) => (b.id < a.id ? b : a));
}

/**
 * Index keys grouped by the path they align to (spec D6). Not merged yet: the
 * kept Drive file is chosen from these candidates first, and the merge then
 * follows that choice.
 */
function alignIndexKeys(index: SyncIndex, aligner: CaseAligner): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const key of Object.keys(index)) {
    const path = aligner.align(key, "file");
    const keys = out.get(path);
    if (keys) keys.push(key);
    else out.set(path, [key]);
  }
  return out;
}

/**
 * Which of several Drive files at one aligned path the engine tracks (spec
 * D4). Never by listing order, which `listTree` does not keep stable, and not
 * by newest: swapping the tracked file between runs reads as a remote change,
 * and with a local edit as a conflict copy. The file the index already tracks
 * wins, then the one already named like the vault, then the lowest id.
 */
function pickKept(path: string, members: RemoteEntry[], indexKeys: string[], index: SyncIndex): RemoteEntry {
  const member = (id: string): RemoteEntry | undefined => members.find((m) => m.id === id);

  const own = indexKeys.includes(path) ? member(index[path].id) : undefined;
  if (own) return own;
  for (const key of [...indexKeys].sort()) {
    const tracked = member(index[key].id);
    if (tracked) return tracked;
  }
  const named = members.filter((m) => m.path === path);
  return lowestId(named.length ? named : members);
}

/**
 * One index entry per aligned path (spec D6). An index doubled by the old bug
 * holds `IELTS/x` and `Ielts/x` for one file; keeping the entry of the Drive
 * file actually tracked gives the right base, so healing transfers nothing.
 * Each rule narrows the candidates only when it matches one of them.
 */
function mergeIndex(
  candidates: Map<string, string[]>,
  index: SyncIndex,
  remote: Map<string, RemoteEntry>,
): SyncIndex {
  const merged: SyncIndex = {};
  for (const [path, keys] of candidates) {
    let left = keys;
    const narrow = (keep: (key: string) => boolean): void => {
      const hit = left.filter(keep);
      if (hit.length) left = hit;
    };
    const keptId = remote.get(path)?.id;
    narrow((key) => index[key].id === keptId);
    narrow((key) => key === path);
    merged[path] = index[[...left].sort()[0]];
  }
  return merged;
}

const SIDE_WORDS = {
  local: { where: "locally", from: "from Google Drive", deleteThere: "delete them in Google Drive too" },
  remote: { where: "in Google Drive", from: "from this vault", deleteThere: "delete them from this vault too" },
};

/**
 * The deletion guard's stop message (spec D9). "Reset sync state" re-compares
 * by content and copies a file missing on one side back from the other, so it
 * restores files rather than accepting their deletion. To keep a deletion the
 * files have to go on the other side too; then Reset has nothing to restore.
 */
function guardMessage(side: keyof typeof SIDE_WORDS, vanished: string[], indexed: number): string {
  const w = SIDE_WORDS[side];
  const more = vanished.length > 3 ? ` and ${vanished.length - 3} more` : "";
  return (
    `${vanished.length} of ${indexed} tracked files disappeared ${w.where}, ` +
    `for example ${vanished.slice(0, 3).join(", ")}${more}. Sync stopped without changing anything. ` +
    `To get them back, run "Reset sync state": it copies them back ${w.from}. ` +
    `If you deleted them on purpose, ${w.deleteThere}, then run "Reset sync state".`
  );
}

export class SyncEngine {
  /** Paths the engine is writing, so vault events do not re-trigger a sync. */
  readonly suppressed = new Set<string>();

  /**
   * `trash` moves a local file out of the way on a remote delete. The caller
   * supplies it so files Obsidian indexes go through the user's own deletion
   * preference; the default is the vault's `.trash`, which also covers the
   * dotfolders the Vault API does not see.
   */
  constructor(
    private adapter: DataAdapter,
    private drive: DriveClient,
    private log: Logger,
    private trash: (path: string) => Promise<void> = (path) => adapter.trashLocal(path),
  ) {}

  /** The vault's files, and the folders walked to find them (spec D3: their spellings pair with Drive's). */
  async scanLocal(filter: PathFilter): Promise<{ files: Map<string, LocalEntry>; folders: Set<string> }> {
    const out = new Map<string, LocalEntry>();
    const folders = new Set<string>();

    const walk = async (dir: string): Promise<void> => {
      const listing = await this.adapter.list(dir);

      for (const folder of listing.folders) {
        const p = canonical(folder);
        if (filter.excludes(p)) continue;
        folders.add(p);
        await walk(p);
      }

      for (const file of listing.files) {
        const p = canonical(file);
        if (filter.excludes(p)) continue;
        const stat = await this.adapter.stat(p);
        if (!stat || stat.type !== "file") continue;
        out.set(p, { path: p, size: stat.size, mtime: stat.mtime });
      }
    };

    await walk("/");
    return { files: out, folders };
  }

  private async localHash(path: string): Promise<string> {
    const data = await this.adapter.readBinary(path);
    return md5(data);
  }

  /**
   * Whether the vault's file system treats names that differ only in case as
   * one (spec D10). Pairing stays off unless the probe says so: on a
   * case-sensitive vault `IELTS` and `Ielts` really are two folders. The probe
   * folder (the config dir) exists in every vault, so the answer is the same
   * on every run; an answer that flipped between runs would make files read as
   * deleted. A failing `exists` propagates, before anything is changed.
   */
  private async probeCaseInsensitive(probePath?: string): Promise<boolean> {
    if (!probePath) return false;
    const swapped = swapCase(probePath);
    if (swapped === probePath) return false;
    return this.adapter.exists(swapped);
  }

  async run(index: SyncIndex, opts: EngineOptions): Promise<{ report: SyncReport; index: SyncIndex }> {
    const filter = new PathFilter(opts.exclude);
    const report: SyncReport = {
      uploaded: 0,
      downloaded: 0,
      deletedLocal: 0,
      deletedRemote: 0,
      conflicts: [],
      skipped: [],
      rejected: [],
      errors: [],
    };

    // The steps run in this order because each one feeds the next (spec D14):
    // the aligner needs both sides, the kept Drive file needs the index
    // candidates, and the index merge needs the kept Drive file.
    const foldCase = await this.probeCaseInsensitive(opts.caseProbePath);
    const { files: local, folders: localFolders } = await this.scanLocal(filter);
    const listing = await this.drive.listTree(opts.concurrency, opts.expectedRoot);
    const { files, rejected } = listing;
    // Older or fake drives may not return the field at all.
    const unsupported = listing.unsupported ?? [];
    report.rejected.push(...rejected);

    const aligner = new CaseAligner({
      caseInsensitive: foldCase,
      vaultFiles: local.keys(),
      vaultFolders: localFolders,
      // The root folder is listed under "", which is no folder name.
      driveFolders: [...listing.folders.keys()].filter((p) => p !== ""),
      driveFiles: files.map((r) => r.path),
    });

    // Google-native files (Docs, Sheets, …) and shortcuts have no bytes to
    // download. Name them once in the report; they never enter the index.
    for (const p of unsupported) {
      if (filter.excludes(aligner.align(p, "file"))) continue;
      report.skipped.push(`${p} (Google Docs, Sheets and similar files are not synced)`);
    }

    // A Drive file whose name this device refuses still exists in Drive. Hold
    // it: its index entry is kept as is and it takes no part in the deletion
    // guard or in reconciling, so it is neither counted nor acted on as a
    // remote delete (Windows refuses names that earlier versions accepted).
    // A Google-native item at a tracked path is held the same way: its path is
    // occupied in Drive, so the vault copy must not be trashed as "deleted there".
    // A refused *folder* is not listed, so everything tracked under it is held too.
    // Held paths are aligned like every other Drive path (spec D5), or an index
    // entry under the vault's spelling would miss them and count as deleted.
    const heldExact = new Set([...rejected, ...unsupported].map((p) => aligner.align(p, "file")));
    const heldPrefixes = rejected.map((r) => `${aligner.align(r, "folder")}/`);
    const held = {
      has: (p: string): boolean => heldExact.has(p) || heldPrefixes.some((pre) => p.startsWith(pre)),
    };

    const candidates = alignIndexKeys(index, aligner);
    const remote = this.placeRemotes(files, aligner, filter, candidates, index, report);
    const merged = mergeIndex(candidates, index, remote);

    if (this.guardStops(merged, local, remote, (p) => held.has(p) || filter.excludes(p), opts, report)) {
      // Nothing was changed, so the caller keeps the index it passed in.
      return { report, index };
    }

    const next: SyncIndex = { ...merged };
    const paths = new Set<string>(
      [...local.keys(), ...remote.keys(), ...Object.keys(merged)].filter((p) => !held.has(p)),
    );
    const tasks = [...paths].sort();

    await pool(tasks, opts.concurrency, async (path) => {
      try {
        await this.reconcile(path, { local, remote, index: merged, next, report, opts, foldCase });
      } catch (e) {
        this.log.error(`sync failed for ${path}:`, e);
        report.errors.push(`${path}: ${describeError(e)}`);
      }
    });

    return { report, index: next };
  }

  /**
   * Places every Drive file at its aligned path and keeps one per path (spec
   * D4). Another spelling of the kept file's name is reported as a case
   * collision. An exact duplicate (Drive allows two files with one name) is
   * only logged, so a note that comes back after a delete can be traced.
   */
  private placeRemotes(
    files: RemoteEntry[],
    aligner: CaseAligner,
    filter: PathFilter,
    candidates: Map<string, string[]>,
    index: SyncIndex,
    report: SyncReport,
  ): Map<string, RemoteEntry> {
    const groups = new Map<string, RemoteEntry[]>();
    for (const r of files) {
      const path = aligner.align(r.path, "file");
      if (filter.excludes(path)) continue;
      const group = groups.get(path);
      if (group) group.push(r);
      else groups.set(path, [r]);
    }

    const remote = new Map<string, RemoteEntry>();
    for (const [path, members] of groups) {
      const kept = members.length === 1 ? members[0] : pickKept(path, members, candidates.get(path) ?? [], index);
      const reported = new Set<string>();
      for (const m of members) {
        if (m === kept) continue;
        if (m.path === kept.path) {
          this.log.warn("duplicate Drive file ignored:", m.path, m.id);
        } else if (!reported.has(m.path)) {
          // On a case-insensitive vault both names are one file here.
          reported.add(m.path);
          report.skipped.push(`${m.path} (case collision with ${kept.path})`);
        }
      }
      remote.set(path, { ...kept, path });
    }
    return remote;
  }

  /**
   * A vault that vanished locally (wrong folder opened, iCloud not yet
   * hydrated) or a folder trashed in Drive would otherwise propagate as a
   * mass delete. Bail out and let a human look first. Excluded and held
   * entries are not counted: they were not deleted, only left out of the sync
   * (spec D8). Returns true when the sync must stop.
   */
  private guardStops(
    merged: SyncIndex,
    local: Map<string, LocalEntry>,
    remote: Map<string, RemoteEntry>,
    uncounted: (path: string) => boolean,
    opts: EngineOptions,
    report: SyncReport,
  ): boolean {
    const goneLocal: string[] = [];
    const goneRemote: string[] = [];
    let indexed = 0;
    for (const p of Object.keys(merged)) {
      if (uncounted(p)) continue;
      indexed++;
      if (!local.has(p)) goneLocal.push(p);
      if (!remote.has(p)) goneRemote.push(p);
    }

    const limit = Math.max(10, Math.floor(indexed * opts.deletionGuardRatio));
    const side = goneLocal.length > limit ? "local" : goneRemote.length > limit ? "remote" : undefined;
    if (!side) return false;

    const vanished = (side === "local" ? goneLocal : goneRemote).sort();
    report.vanished = vanished;
    report.aborted = guardMessage(side, vanished, indexed);
    // The notice has room for a few names only; the console gets them all.
    this.log.warn(
      `sync stopped: ${vanished.length} tracked files disappeared ${SIDE_WORDS[side].where}:`,
      vanished.join(", "),
    );
    return true;
  }

  private async reconcile(
    path: string,
    ctx: {
      local: Map<string, LocalEntry>;
      remote: Map<string, RemoteEntry>;
      index: SyncIndex;
      next: SyncIndex;
      report: SyncReport;
      opts: EngineOptions;
      /** The probe's answer: uploads reuse a Drive folder that differs only in case. */
      foldCase: boolean;
    },
  ): Promise<void> {
    const { local, remote, index, next, report, opts, foldCase } = ctx;
    const L = local.get(path);
    const R = remote.get(path);
    const B: IndexEntry | undefined = index[path];

    if (L && L.size > opts.maxFileBytes) {
      report.skipped.push(`${path} (${(L.size / 1048576).toFixed(1)} MB over the size limit)`);
      return;
    }
    if (R && R.size > opts.maxFileBytes) {
      report.skipped.push(`${path} (remote copy over the size limit)`);
      return;
    }

    // Both gone — the tombstone has served its purpose.
    if (!L && !R) {
      delete next[path];
      return;
    }

    // --- one side only ------------------------------------------------------
    if (L && !R) {
      if (!B) return this.upload(path, next, report, foldCase);
      // Known to both before, now missing remotely: deleted there.
      const localMd5 = await this.localHash(path);
      if (localMd5 === B.md5) {
        await this.deleteLocal(path, next, report);
      } else {
        // Edited here since the last sync — re-upload rather than lose the edit.
        await this.upload(path, next, report, foldCase);
      }
      return;
    }

    if (!L && R) {
      if (!B) return this.download(path, R, next, report);
      if (R.md5 && R.md5 === B.md5) {
        await this.deleteRemote(path, R, next, report);
      } else {
        // Changed remotely after being deleted here — bring it back.
        await this.download(path, R, next, report);
      }
      return;
    }

    if (!L || !R) return;

    // --- present on both ----------------------------------------------------
    const cheapUnchanged = B !== undefined && L.size === B.size && L.mtime === B.mtime;
    const localMd5 = cheapUnchanged ? B.md5 : await this.localHash(path);
    const remoteMd5 = R.md5;

    if (remoteMd5 && localMd5 === remoteMd5) {
      // Identical content; just make sure the index reflects reality.
      next[path] = { id: R.id, md5: localMd5, size: L.size, mtime: L.mtime };
      return;
    }

    const localChanged = !B || localMd5 !== B.md5;
    // Drive omits md5Checksum for its own native types; fall back to size so a
    // missing checksum does not read as "changed" on every pass.
    const remoteChanged = !B || (remoteMd5 ? remoteMd5 !== B.md5 : R.size !== B.size);

    if (localChanged && !remoteChanged) return this.upload(path, next, report, foldCase);
    if (remoteChanged && !localChanged) return this.download(path, R, next, report);

    // Both sides moved and the content differs. Never merge Markdown silently:
    // keep this device's version beside the remote one and let the user decide.
    const side = conflictPath(path, opts.deviceName, new Date());
    const mine = await this.adapter.readBinary(path);

    this.suppressed.add(side);
    try {
      await this.adapter.writeBinary(side, mine);
    } finally {
      this.suppressed.delete(side);
    }

    await this.download(path, R, next, report);
    await this.upload(side, next, report, foldCase);
    report.conflicts.push(side);
  }

  private async upload(path: string, next: SyncIndex, report: SyncReport, foldCase: boolean): Promise<void> {
    const data = await this.adapter.readBinary(path);
    const existingId = next[path]?.id;
    const file = await this.drive.upload({
      path,
      data,
      mime: mimeFor(path),
      fileId: existingId,
      foldCase,
    });
    const stat = await this.adapter.stat(path);
    next[path] = {
      id: file.id,
      md5: file.md5Checksum ?? md5(data),
      size: stat?.size ?? data.byteLength,
      mtime: stat?.mtime ?? Date.now(),
    };
    report.uploaded++;
    this.log.debug("uploaded", path);
  }

  private async download(
    path: string,
    remote: RemoteEntry,
    next: SyncIndex,
    report: SyncReport,
  ): Promise<void> {
    if (!isSafeVaultPath(path)) {
      throw new Error(`refusing to write an unsafe path from Drive: ${JSON.stringify(path)}`);
    }

    const data = await this.drive.download(remote.id);

    // Verify what arrived is what Drive said it had, before it touches the vault.
    const actual = md5(data);
    if (remote.md5 && actual !== remote.md5) {
      throw new Error(
        `checksum mismatch downloading ${path} (expected ${remote.md5}, got ${actual})`,
      );
    }

    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

    this.suppressed.add(path);
    try {
      // adapter.mkdir creates a single level, so walk the chain.
      let built = "";
      for (const segment of dir ? dir.split("/") : []) {
        built = built ? `${built}/${segment}` : segment;
        if (!(await this.adapter.exists(built))) await this.adapter.mkdir(built);
      }
      await this.adapter.writeBinary(path, data);
    } finally {
      this.suppressed.delete(path);
    }

    const stat = await this.adapter.stat(path);
    next[path] = {
      id: remote.id,
      md5: actual,
      size: stat?.size ?? data.byteLength,
      mtime: stat?.mtime ?? Date.now(),
    };
    report.downloaded++;
    this.log.debug("downloaded", path);
  }

  private async deleteLocal(path: string, next: SyncIndex, report: SyncReport): Promise<void> {
    this.suppressed.add(path);
    try {
      if (await this.adapter.exists(path)) await this.trash(path);
    } finally {
      this.suppressed.delete(path);
    }
    delete next[path];
    report.deletedLocal++;
    this.log.debug("deleted locally", path);
  }

  private async deleteRemote(
    path: string,
    remote: RemoteEntry,
    next: SyncIndex,
    report: SyncReport,
  ): Promise<void> {
    try {
      await this.drive.trash(remote.id);
    } catch (e) {
      // A 403 AuthError is a permission refusal (throttled 403s arrive as a
      // DriveError): in a shared folder a non-owner cannot trash someone else's
      // file. Retrying would fail on every sync, so drop the entry instead —
      // the next sync sees it as remote-only and downloads it again, so nothing
      // is lost. Any other failure rethrows and keeps today's error path
      // (reported, entry kept, retried next time).
      if (e instanceof AuthError && e.status === 403) {
        delete next[path];
        report.skipped.push(
          `${path} (can't delete in Drive: you don't own this file; it will come back on the next sync)`,
        );
        this.log.debug("remote delete refused", path);
        return;
      }
      throw e;
    }
    delete next[path];
    report.deletedRemote++;
    this.log.debug("trashed remotely", path);
  }
}

export function summarize(report: SyncReport): string {
  if (report.aborted) return report.aborted;
  const bits: string[] = [];
  if (report.uploaded) bits.push(`${report.uploaded} up`);
  if (report.downloaded) bits.push(`${report.downloaded} down`);
  if (report.deletedRemote) bits.push(`${report.deletedRemote} removed remotely`);
  if (report.deletedLocal) bits.push(`${report.deletedLocal} removed locally`);
  if (report.conflicts.length) bits.push(`${report.conflicts.length} conflict(s)`);
  if (report.skipped.length) bits.push(`${report.skipped.length} skipped`);
  if (report.rejected.length) bits.push(`${report.rejected.length} unusable name(s) skipped`);
  if (report.errors.length) bits.push(`${report.errors.length} error(s)`);
  return bits.length ? `Sync: ${bits.join(", ")}` : "Sync: already up to date";
}

export function notifyReport(report: SyncReport): void {
  new Notice(summarize(report), report.errors.length || report.aborted ? 10000 : 4000);
}
