// THE APP'S HALF OF SHARE TO COLLIE (fork): the worker's half and the whole story are in lib/share-target.ts.
// Split off so the worker build (tsconfig.worker.json) never sees sessionStorage or the window.

import { isShareId, SHARE_NONE, SHARE_QUERY, shareCacheName, takeShare, type SharedItems } from "@/lib/share-target";

/** Where the pending id waits between boot and the first composer. */
export const PENDING_KEY = "collie:share:pending";

function session(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** The share id the address carries (`?share=<id>` and nothing else), or null. Pure. */
export function shareIdOf(search: string): string | null {
  const params = new URLSearchParams(search);
  const id = params.get(SHARE_QUERY);
  if (id === null || [...params.keys()].length !== 1 || !isShareId(id)) return null;
  return id;
}

/**
 * At boot, before the router reads the address: a share id moves into sessionStorage, and the address
 * becomes the launch session (`launch`, a pane path the app made) or the mount's root.
 */
export function applyShare(base: string, launch: string | null): void {
  const id = shareIdOf(globalThis.location.search);
  if (id === null) return;
  session()?.setItem(PENDING_KEY, id);
  const root = base.endsWith("/") ? base : `${base}/`;
  globalThis.history.replaceState(null, "", launch === null ? root : `${root}${launch.slice(1)}`);
}

/** Whether a share waits for a composer (or for its notice that it did not arrive). */
export function sharePending(): boolean {
  return session()?.getItem(PENDING_KEY) != null;
}

/**
 * The waiting share, taken exactly once: `"none"` when the bridge said it never reached a worker, the
 * items when they are still kept, null when nothing waits or the share expired. The pending id is
 * cleared before the read, so two composers mounting at once cannot both take it.
 */
export async function takePendingShare(base: string, now: number = Date.now()): Promise<SharedItems | "none" | null> {
  const store = session();
  const id = store?.getItem(PENDING_KEY) ?? null;
  if (id === null) return null;
  store?.removeItem(PENDING_KEY);
  if (id === SHARE_NONE) return "none";
  if (!("caches" in globalThis)) return null;
  const mount = new URL(base, globalThis.location.href);
  const cache = await caches.open(shareCacheName(mount.pathname));
  return takeShare(cache, mount.href, id, now);
}
