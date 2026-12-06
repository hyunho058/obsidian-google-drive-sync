/**
 * TT3 — acceptance tests for R3 (spec: specs/case-insensitive-paths/spec.md;
 * decision D7). The real DriveClient is driven through setRequestUrlHandler:
 * the root is set, then a real `listTree` call (answered here) fills the
 * folder cache, and only the requests made after that listing are inspected.
 * No R3 sub-requirement is manual.
 */
import { TokenManager } from "../src/auth/oauth";
import { DriveClient } from "../src/drive/client";
import { setRequestUrlHandler } from "./obsidian-stub";
import { test, eq, assert, run } from "./harness";

const FOLDER = "application/vnd.google-apps.folder";
const ROOT = "R";

type Req = { url: string; method: string; body?: string | ArrayBuffer };
type Res = { status: number; json?: unknown };

let seen: Req[] = [];

/** Routes every requestUrl call through `answer`, recording URL, method and body. */
function serve(answer: (req: Req, u: URL) => Res): void {
  seen = [];
  setRequestUrlHandler(async (raw) => {
    const r = raw as { url: string; method?: string; body?: string | ArrayBuffer };
    const req = { url: r.url, method: r.method ?? "GET", body: r.body };
    seen.push(req);
    const res = answer(req, new URL(req.url));
    const json = res.json ?? {};
    return { status: res.status, json, text: JSON.stringify(json), headers: {}, arrayBuffer: new ArrayBuffer(0) };
  });
}

function client(): DriveClient {
  const tokens = { getAccessToken: async () => "t", invalidate() {} } as unknown as TokenManager;
  const log = { debug() {}, warn() {} };
  return new DriveClient(tokens, log, async () => {});
}

const qOf = (url: string) => new URL(url).searchParams.get("q") ?? "";
const isListing = (r: Req) => r.method === "GET" && /^'[^']*' in parents and trashed=false$/.test(qOf(r.url));
const isNameQuery = (r: Req) => r.method === "GET" && qOf(r.url).startsWith("name=");
/** A folder create is a POST to the metadata endpoint, not the upload endpoint. */
const isFolderCreate = (r: Req) => r.method === "POST" && new URL(r.url).pathname === "/drive/v3/files";
const isUpload = (r: Req) => new URL(r.url).pathname.startsWith("/upload/drive/v3/files");

/**
 * Answers the listing of the root with `rootChildren` (subfolders list empty),
 * a name query with no files, a folder create with `F2`, and an upload with a
 * file resource.
 */
function driveWith(rootChildren: { id: string; name: string }[]): void {
  serve((req) => {
    if (isListing(req)) {
      const parent = qOf(req.url).match(/^'([^']*)'/)![1];
      const files = parent === ROOT ? rootChildren.map((f) => ({ ...f, mimeType: FOLDER })) : [];
      return { status: 200, json: { files } };
    }
    if (isNameQuery(req)) return { status: 200, json: { files: [] } };
    if (isFolderCreate(req)) return { status: 200, json: { id: "F2" } };
    if (isUpload(req)) {
      return {
        status: 200,
        json: { id: "N1", name: "n.md", mimeType: "text/markdown", md5Checksum: "x", size: "2", modifiedTime: "2026-01-01T00:00:00Z" },
      };
    }
    return { status: 500, json: { error: { message: `unexpected request ${req.method} ${req.url}` } } };
  });
}

/** A client whose cache was filled by a real listTree; returns it and the requests made after the listing. */
async function listed(rootChildren: { id: string; name: string }[]): Promise<{ c: DriveClient; after: () => Req[] }> {
  driveWith(rootChildren);
  const c = client();
  c.setRoot(ROOT);
  await c.listTree();
  const mark = seen.length;
  return { c, after: () => seen.slice(mark) };
}

function multipartMetadata(body: string | ArrayBuffer | undefined): Record<string, unknown> {
  const text = typeof body === "string" ? body : new TextDecoder().decode(new Uint8Array(body ?? new ArrayBuffer(0)));
  const m = text.match(/\r\n\r\n(\{[\s\S]*?\})\r\n--/);
  assert(m, `no JSON metadata part in the upload body: ${text.slice(0, 200)}`);
  return JSON.parse(m![1]) as Record<string, unknown>;
}

// ------------------------------------------------------------------- R3.1

test("R3.1 with foldCase a cached folder of another case is reused without a create", async () => {
  const { c, after } = await listed([{ id: "F1", name: "Ielts" }]);
  const id = await (c.ensureFolder as (d: string, f?: boolean) => Promise<string>).call(c, "IELTS", true);
  eq(id, "F1", "folder id");
  eq(after().filter((r) => r.method === "POST").map((r) => r.url), [], "POSTs after the listing");
});

// ------------------------------------------------------------------- R3.2

test("R3.2 without foldCase resolution stays exact: one name query for IELTS and one create", async () => {
  const { c, after } = await listed([{ id: "F1", name: "Ielts" }]);
  const id = await c.ensureFolder("IELTS");
  const queries = after().filter(isNameQuery);
  eq(queries.length, 1, "name queries");
  assert(qOf(queries[0].url).includes("name='IELTS'"), `query lacks name='IELTS': ${qOf(queries[0].url)}`);
  eq(after().filter(isFolderCreate).length, 1, "folder-create POSTs");
  eq(id, "F2", "folder id");
});

// ------------------------------------------------------------------- R3.3

test("R3.3 the exact spelling wins when several cases are cached, else the first in sorted order", async () => {
  const { c, after } = await listed([
    { id: "F1", name: "Ielts" },
    { id: "F3", name: "IELTS" },
  ]);
  const ensure = c.ensureFolder as (d: string, f?: boolean) => Promise<string>;
  const exact = await ensure.call(c, "IELTS", true);
  const lower = await ensure.call(c, "ielts", true);
  eq([exact, lower], ["F3", "F3"], "folder ids for IELTS and ielts");
  eq(after().filter(isFolderCreate).map((r) => r.url), [], "folder-create requests");
});

// ------------------------------------------------------------------- R3.4

test("R3.4 upload forwards foldCase so IELTS/n.md lands in the cached Ielts folder", async () => {
  const { c, after } = await listed([{ id: "F1", name: "Ielts" }]);
  const data = new TextEncoder().encode("hi").buffer as ArrayBuffer;
  await (c.upload as (o: { path: string; data: ArrayBuffer; mime: string; fileId?: string; foldCase?: boolean }) => Promise<unknown>).call(c, {
    path: "IELTS/n.md",
    data,
    mime: "text/markdown",
    foldCase: true,
  });
  const uploads = after().filter(isUpload);
  eq(uploads.length, 1, "upload requests");
  assert(new URL(uploads[0].url).searchParams.get("uploadType") === "multipart", "not a multipart upload");
  eq(multipartMetadata(uploads[0].body).parents, ["F1"], "upload metadata parents");
  eq(after().filter(isFolderCreate).map((r) => r.url), [], "folder-create POSTs");
});

void run();
