import { afterEach, describe, expect, it, vi } from "vitest";

import { __resetAcceptedShare, acceptShare, applyShare, PENDING_KEY, shareAccepted, shareIdOf, sharePending, sweepOldShares, takeAcceptedShare, takePendingShare } from "./share-inbox";
import { shareCacheName, SHARE_TTL_MS, storeShare } from "./share-target";

// The app's half of Share to Collie (fork): the id leaves the address at boot, the app opens the launch session,
// the confirm sheet takes the share exactly once, and a composer gets only what the operator accepted.

const ID = "0123abcd-0123-4abc-8def-0123456789ab";

afterEach(() => {
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  __resetAcceptedShare();
});

/** A Map standing in for one Cache Storage cache. */
function mapCache() {
  const map = new Map<string, Response>();
  return {
    map,
    put: async (r: Request, res: Response) => void map.set(r.url, res),
    match: async (r: Request) => map.get(r.url)?.clone(),
    delete: async (r: Request) => map.delete(r.url),
    keys: async () => [...map.keys()].map((u) => new Request(u)),
  };
}

describe("shareIdOf", () => {
  it("reads ?share=<id> alone, and nothing else", () => {
    expect(shareIdOf(`?share=${ID}`)).toBe(ID);
    expect(shareIdOf("?share=none")).toBe("none");
    expect(shareIdOf(`?share=${ID}&x=1`)).toBeNull();
    expect(shareIdOf("?share=../../x")).toBeNull();
    expect(shareIdOf("")).toBeNull();
  });
});

describe("applyShare", () => {
  it("moves the id to sessionStorage and opens the launch session", () => {
    history.replaceState(null, "", `/?share=${ID}`);
    applyShare("/", "/pane/assistant%3Ainbox");
    expect(sessionStorage.getItem(PENDING_KEY)).toBe(ID);
    expect(location.pathname + location.search).toBe("/pane/assistant%3Ainbox");
  });

  it("opens the mount's root when no launch session is set", () => {
    history.replaceState(null, "", `/collie/?share=none`);
    applyShare("/collie/", null);
    expect(sharePending()).toBe(true);
    expect(location.pathname + location.search).toBe("/collie/");
  });

  it("leaves the address alone when sessionStorage refuses the id", () => {
    history.replaceState(null, "", `/?share=${ID}`);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => applyShare("/", null)).not.toThrow();
    vi.restoreAllMocks();
    expect(location.search).toBe(`?share=${ID}`);
  });

  it("leaves any other address alone", () => {
    history.replaceState(null, "", "/pane/x?share=nope");
    applyShare("/", null);
    expect(sharePending()).toBe(false);
    expect(location.pathname + location.search).toBe("/pane/x?share=nope");
  });
});

describe("takePendingShare", () => {
  it("takes the share once, from the mount's cache", async () => {
    const cache = mapCache();
    const opened: string[] = [];
    vi.stubGlobal("caches", { open: async (name: string) => (opened.push(name), cache) });
    await storeShare(cache, `${location.origin}/`, { files: [new File(["x"], "a.ogg", { type: "audio/ogg" })], text: "", dropped: 0 }, Date.now(), ID);
    sessionStorage.setItem(PENDING_KEY, ID);
    const got = await takePendingShare("/");
    expect(opened).toEqual([shareCacheName("/")]);
    expect(got !== null && got !== "none" && got !== "failed" && got !== "expired" ? got.files.map((f) => f.name) : got).toEqual(["a.ogg"]);
    expect(sharePending()).toBe(false);
    expect(await takePendingShare("/")).toBeNull();
  });

  it("says none when the bridge answered the share, and failed when the worker could keep nothing", async () => {
    sessionStorage.setItem(PENDING_KEY, "none");
    expect(await takePendingShare("/")).toBe("none");
    sessionStorage.setItem(PENDING_KEY, "failed");
    expect(await takePendingShare("/")).toBe("failed");
    expect(sharePending()).toBe(false);
  });

  it("says failed, not expired, when there is no Cache Storage or it refuses", async () => {
    vi.stubGlobal("caches", undefined);
    Reflect.deleteProperty(globalThis, "caches");
    sessionStorage.setItem(PENDING_KEY, ID);
    expect(await takePendingShare("/")).toBe("failed");
    vi.stubGlobal("caches", {
      open: async () => {
        throw new Error("denied");
      },
    });
    sessionStorage.setItem(PENDING_KEY, ID);
    expect(await takePendingShare("/")).toBe("failed");
  });
});

describe("sweepOldShares", () => {
  it("removes a share nobody took, at app start", async () => {
    const cache = mapCache();
    vi.stubGlobal("caches", { has: async () => true, open: async () => cache });
    await storeShare(cache, `${location.origin}/`, { files: [new File(["x"], "a.ogg")], text: "", dropped: 0 }, 0, ID);
    await sweepOldShares("/", SHARE_TTL_MS + 1);
    expect(cache.map.size).toBe(0);
  });
});

describe("accepted shares", () => {
  it("are taken once", () => {
    expect(takeAcceptedShare()).toBeNull();
    acceptShare({ files: [], text: "hi", dropped: 0 });
    expect(shareAccepted()).toBe(true);
    expect(takeAcceptedShare()?.text).toBe("hi");
    expect(shareAccepted()).toBe(false);
    expect(takeAcceptedShare()).toBeNull();
  });
});
