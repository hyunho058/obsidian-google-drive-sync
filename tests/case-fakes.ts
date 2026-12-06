/**
 * Shared fakes for the case-insensitive-paths acceptance tests
 * (spec: specs/case-insensitive-paths/spec.md, task T0). Not a `*.test.ts`
 * file, so tests/run.mjs does not run it on its own.
 *
 * `fakeVault` models the vault's file system. In case-insensitive mode it
 * behaves like APFS: lookups ignore case, the first spelling written is kept,
 * and a file written under a differently cased folder lands in the folder that
 * already exists. Folders are implied by file paths, plus any `mkdir`.
 *
 * `fakeDrive` returns a fixed listing and records every upload, download and
 * trash call.
 */
import { DataAdapter } from "obsidian";
import { DriveClient } from "../src/drive/client";
import { RemoteEntry } from "../src/drive/types";
import { Logger } from "../src/util/log";
import { md5 } from "../src/util/md5";

export const enc = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;
export const dec = (b: ArrayBuffer): string => new TextDecoder().decode(new Uint8Array(b));
export const md5Of = (s: string): string => md5(enc(s));

export interface FakeVault {
  adapter: DataAdapter;
  /** Paths passed to writeBinary, in call order, as the caller spelled them. */
  writes: string[];
  /** Paths passed to trashLocal, in call order. */
  trashed: string[];
  /** Paths passed to mkdir, in call order. */
  mkdirs: string[];
  /** Every stored file path, with the spelling the file system keeps. */
  paths(): string[];
  /** Contents of a stored file (looked up as the file system would), or undefined. */
  read(path: string): string | undefined;
}

export function fakeVault(
  files: Record<string, string>,
  opts: { caseInsensitive: boolean; existsThrows?: boolean },
): FakeVault {
  const ci = opts.caseInsensitive;
  const key = (p: string): string => (ci ? p.toLowerCase() : p);
  const data = new Map<string, { path: string; bytes: ArrayBuffer }>();
  const explicitFolders = new Map<string, string>(); // key -> spelling
  const writes: string[] = [];
  const trashed: string[] = [];
  const mkdirs: string[] = [];

  const strip = (p: string): string => p.replace(/^\/+|\/+$/g, "");

  /** key -> spelling of every folder, implied by files or made by mkdir. */
  const folderMap = (): Map<string, string> => {
    const out = new Map<string, string>(explicitFolders);
    for (const { path } of data.values()) {
      const segs = path.split("/");
      for (let i = 1; i < segs.length; i++) {
        const f = segs.slice(0, i).join("/");
        if (!out.has(key(f))) out.set(key(f), f);
      }
    }
    return out;
  };

  /** The spelling a new path gets on disk: existing folders keep their case. */
  const onDisk = (p: string): string => {
    if (!ci) return p;
    const folders = folderMap();
    const segs = p.split("/");
    let built = "";
    for (let i = 0; i < segs.length; i++) {
      const next = built ? `${built}/${segs[i]}` : segs[i];
      if (i < segs.length - 1) {
        built = folders.get(key(next)) ?? next;
      } else {
        built = next;
      }
    }
    return built;
  };

  for (const [p, c] of Object.entries(files)) {
    const path = onDisk(strip(p));
    if (!data.has(key(path))) data.set(key(path), { path, bytes: enc(c) });
  }

  const adapter = {
    async list(dir: string) {
      const d = strip(dir);
      const prefix = d === "" ? "" : `${key(d)}/`;
      const outFiles: string[] = [];
      const outFolders = new Set<string>();
      for (const { path } of data.values()) {
        if (!key(path).startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) outFiles.push(path);
        else outFolders.add(path.slice(0, prefix.length + slash));
      }
      for (const spelling of explicitFolders.values()) {
        if (!key(spelling).startsWith(prefix)) continue;
        const rest = spelling.slice(prefix.length);
        if (rest && !rest.includes("/")) outFolders.add(spelling);
      }
      return { files: outFiles, folders: [...outFolders] };
    },
    async stat(p: string) {
      const hit = data.get(key(strip(p)));
      if (hit) return { type: "file", size: hit.bytes.byteLength, mtime: 1, ctime: 1 };
      if (folderMap().has(key(strip(p)))) return { type: "folder", size: 0, mtime: 1, ctime: 1 };
      return null;
    },
    async exists(p: string, sensitive?: boolean) {
      if (opts.existsThrows) throw new Error("exists failed (fake)");
      const s = strip(p);
      if (ci && !sensitive) return data.has(key(s)) || folderMap().has(key(s));
      // Exact spelling.
      for (const { path } of data.values()) if (path === s) return true;
      for (const f of folderMap().values()) if (f === s) return true;
      return false;
    },
    async readBinary(p: string) {
      const hit = data.get(key(strip(p)));
      if (!hit) throw new Error(`no such file: ${p}`);
      return hit.bytes;
    },
    async writeBinary(p: string, bytes: ArrayBuffer) {
      const s = strip(p);
      writes.push(s);
      const existing = data.get(key(s));
      const path = existing ? existing.path : onDisk(s);
      data.set(key(path), { path, bytes });
    },
    async mkdir(p: string) {
      const s = strip(p);
      mkdirs.push(s);
      const spelling = onDisk(s);
      if (!folderMap().has(key(spelling))) explicitFolders.set(key(spelling), spelling);
    },
    async trashLocal(p: string) {
      trashed.push(strip(p));
      data.delete(key(strip(p)));
    },
  };

  return {
    adapter: adapter as unknown as DataAdapter,
    writes,
    trashed,
    mkdirs,
    paths: () => [...data.values()].map((v) => v.path).sort(),
    read: (p) => {
      const hit = data.get(key(strip(p)));
      return hit ? dec(hit.bytes) : undefined;
    },
  };
}

export interface UploadCall {
  path: string;
  data: ArrayBuffer;
  mime: string;
  fileId?: string;
  foldCase?: boolean;
}

export interface FakeDrive {
  drive: DriveClient;
  uploads: UploadCall[];
  downloads: string[];
  trashed: string[];
}

export function fakeDrive(
  files: RemoteEntry[],
  opts: {
    rejected?: string[];
    unsupported?: string[];
    folders?: [string, string][];
    bytes?: Record<string, string>;
  } = {},
): FakeDrive {
  const uploads: UploadCall[] = [];
  const downloads: string[] = [];
  const trashed: string[] = [];
  let n = 0;
  const drive = {
    async listTree() {
      return {
        files: [...files],
        folders: new Map<string, string>(opts.folders ?? []),
        rejected: [...(opts.rejected ?? [])],
        unsupported: [...(opts.unsupported ?? [])],
      };
    },
    async download(id: string) {
      downloads.push(id);
      const content = opts.bytes?.[id];
      if (content === undefined) throw new Error(`fake drive has no bytes for ${id}`);
      return enc(content);
    },
    async upload(o: UploadCall) {
      uploads.push({ ...o });
      n++;
      return { id: o.fileId ?? `new-${n}`, name: o.path, mimeType: o.mime, md5Checksum: md5(o.data) };
    },
    async trash(id: string) {
      trashed.push(id);
    },
  };
  return { drive: drive as unknown as DriveClient, uploads, downloads, trashed };
}

/** A RemoteEntry whose md5 and size are those of `content`. */
export function remote(path: string, id: string, content: string): RemoteEntry {
  const bytes = enc(content);
  return { path, id, md5: md5(bytes), size: bytes.byteLength, modifiedTime: 0 };
}

/** An index entry matching `content`, with the fake vault's mtime (1). */
export function indexEntry(id: string, content: string): { id: string; md5: string; size: number; mtime: number } {
  const bytes = enc(content);
  return { id, md5: md5(bytes), size: bytes.byteLength, mtime: 1 };
}

export class RecordingLogger extends Logger {
  readonly warns: string[] = [];
  constructor() {
    super(() => false);
  }
  warn(...args: unknown[]): void {
    this.warns.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  }
}

export function recordingLogger(): RecordingLogger {
  return new RecordingLogger();
}

/** The engine options every case-paths engine test starts from (spec › Requirements preamble). */
export const BASE_OPTS = {
  deviceName: "test",
  exclude: [".obsidian/"],
  maxFileBytes: 1e9,
  deletionGuardRatio: 0.2,
  concurrency: 4,
  caseProbePath: ".obsidian",
};
