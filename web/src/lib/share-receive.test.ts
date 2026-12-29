import { File as NodeFile } from "node:buffer";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isShareId, receiveShare, SHARE_FILES_FIELD, SHARE_TTL_MS, storeShare, takeShare, type ShareCache } from "./share-target";

// The worker's answer to a share POST (fork, src/sw.ts). The Request parses its own multipart body, and undici's
// parser accepts only its own realm's File, not jsdom's: the tests run with Node's File as the global, as a
// service worker has one realm.

beforeEach(() => vi.stubGlobal("File", NodeFile));
afterEach(() => vi.unstubAllGlobals());

class MapCache implements ShareCache {
  readonly map = new Map<string, Response>();
  async put(request: Request, response: Response) {
    this.map.set(request.url, response);
  }
  async match(request: Request) {
    return this.map.get(request.url)?.clone();
  }
  async delete(request: Request) {
    return this.map.delete(request.url);
  }
  async keys() {
    return [...this.map.keys()].map((url) => new Request(url));
  }
}

const ID = "0123abcd-0123-4abc-8def-0123456789ab";
const voice = () => new File([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3])], "PTT-20261228-WA0003.opus", { type: "audio/ogg" });

function items(got: Awaited<ReturnType<typeof takeShare>>) {
  if (got === "expired" || got === "failed") throw new Error(`expected items, got ${got}`);
  return got;
}

describe("receiveShare (the worker's answer)", () => {
  const MOUNTED = "https://collie.example/collie/";
  /** The multipart body a share sheet sends: one part per field, files with a name and a type. */
  function post(parts: readonly { name: string; value: string; file?: string; type?: string }[]): Request {
    const b = "share-boundary";
    const body = parts
      .map((p) => {
        const named = p.file === undefined ? `name="${p.name}"` : `name="${p.name}"; filename="${p.file}"\r\nContent-Type: ${p.type ?? "application/octet-stream"}`;
        return `--${b}\r\nContent-Disposition: form-data; ${named}\r\n\r\n${p.value}\r\n`;
      })
      .join("");
    return new Request(`${MOUNTED}share`, { method: "POST", body: `${body}--${b}--\r\n`, headers: { "content-type": `multipart/form-data; boundary=${b}` } });
  }

  it("keeps the share under the mount, sweeps old ones first, and answers with its id", async () => {
    const cache = new MapCache();
    await storeShare(cache, MOUNTED, { files: [voice()], text: "", dropped: 0 }, 0, ID);
    const now = SHARE_TTL_MS + 5;
    const form = post([
      { name: SHARE_FILES_FIELD, value: "OggS", file: "PTT-20261228-WA0003.opus", type: "audio/ogg" },
      { name: SHARE_FILES_FIELD, value: "", file: "empty.ogg", type: "audio/ogg" },
      { name: "text", value: "listen" },
    ]);
    const to = await receiveShare(form, async () => cache, MOUNTED, now);
    const id = new URL(to).searchParams.get("share") ?? "";
    expect(to).toBe(`${MOUNTED}?share=${id}`);
    expect(isShareId(id) && id !== "failed").toBe(true);
    expect([...cache.map.keys()].every((url) => url.startsWith(`${MOUNTED}__share/${id}/`))).toBe(true);
    const got = items(await takeShare(cache, MOUNTED, id, now));
    expect(got.text).toBe("listen");
    expect(got.files.map((f) => f.name)).toEqual(["PTT-20261228-WA0003.opus"]);
  });

  it("answers failed for an empty share, a form that does not read, and a cache that refuses", async () => {
    const cache = new MapCache();
    expect(await receiveShare(post([{ name: "title", value: " " }]), async () => cache, MOUNTED, 0)).toBe(`${MOUNTED}?share=failed`);
    const notAForm = new Request(`${MOUNTED}share`, { method: "POST", body: "x", headers: { "content-type": "text/plain" } });
    expect(await receiveShare(notAForm, async () => cache, MOUNTED, 0)).toBe(`${MOUNTED}?share=failed`);
    const form = post([{ name: "text", value: "hi" }]);
    const refusing = async (): Promise<ShareCache> => {
      throw new Error("quota");
    };
    expect(await receiveShare(form, refusing, MOUNTED, 0)).toBe(`${MOUNTED}?share=failed`);
    expect(cache.map.size).toBe(0);
  });
});

