// THE APP'S HALF OF SHARE TO COLLIE (fork): the worker's half and the whole story are in lib/share-target.ts.
// Split off so the worker build (tsconfig.worker.json) never sees sessionStorage or the window.
//
// Two hand-offs, each taken exactly once:
// - PENDING: the id the worker's redirect carried, from boot (router.tsx) to the confirm sheet
//   (components/share-sheet.tsx), in sessionStorage so a reload before the sheet opens keeps it.
// - ACCEPTED: the items the operator confirmed with Attach, from the sheet to the first composer that is
//   ready (hooks/use-shared-files.ts), in memory. Nothing is uploaded before it is accepted.

import { useSyncExternalStore } from "react";

import { isShareId, SHARE_QUERY, shareCacheName, sweepShares, takeShare, type SharedItems } from "@/lib/share-target";

/** Where the pending id waits between boot and the confirm sheet. */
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
 * becomes the launch session (`launch`, a pane path the app made) or the mount's root. A storage that
 * refuses the id leaves the address as it is, so nothing is lost without the app having seen it.
 */
export function applyShare(base: string, launch: string | null): void {
  const id = shareIdOf(globalThis.location.search);
  if (id === null) return;
  try {
    const store = session();
    if (store === null) return;
    store.setItem(PENDING_KEY, id);
  } catch {
    return;
  }
  const root = base.endsWith("/") ? base : `${base}/`;
  globalThis.history.replaceState(null, "", launch === null ? root : `${root}${launch.slice(1)}`);
}

/** Whether a share id waits for the confirm sheet. */
export function sharePending(): boolean {
  try {
    return session()?.getItem(PENDING_KEY) != null;
  } catch {
    return false;
  }
}

/** What the confirm sheet gets for the waiting id. */
export type PendingShare = SharedItems | "none" | "failed" | "expired";

/**
 * The waiting share, taken exactly once: `"none"` when the bridge said no worker took it, `"failed"` when
 * the worker could keep nothing or the record does not read, `"expired"` when it is gone, the items
 * otherwise; null when nothing waits. The pending id is cleared before the read, so two callers at once
 * cannot both take it.
 */
export async function takePendingShare(base: string, now: number = Date.now()): Promise<PendingShare | null> {
  const store = session();
  let id: string | null = null;
  try {
    id = store?.getItem(PENDING_KEY) ?? null;
    store?.removeItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (id === null) return null;
  if (id === "none" || id === "failed") return id;
  if (!("caches" in globalThis)) return "failed";
  const mount = new URL(base, globalThis.location.href);
  try {
    const cache = await caches.open(shareCacheName(mount.pathname));
    return await takeShare(cache, mount.href, id, now);
  } catch {
    return "failed";
  }
}

/** Remove shares nobody took (older than the TTL), so a share never confirmed does not sit on the phone. */
export async function sweepOldShares(base: string, now: number = Date.now()): Promise<void> {
  if (!("caches" in globalThis)) return;
  const mount = new URL(base, globalThis.location.href);
  try {
    if (!(await caches.has(shareCacheName(mount.pathname)))) return;
    await sweepShares(await caches.open(shareCacheName(mount.pathname)), mount.href, now);
  } catch {
    // Best effort: the next share sweeps again.
  }
}

// ── Accepted: confirmed with Attach, waiting for a composer ──────────────────────────────────────

let accepted: SharedItems | null = null;
let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** The operator confirmed these: the next composer that is ready takes them. Replaces one not taken yet. */
export function acceptShare(items: SharedItems): void {
  accepted = items;
  emit();
}

/** Whether confirmed items wait for a composer. */
export function shareAccepted(): boolean {
  return accepted !== null;
}

/** The confirmed items, taken once; null when none wait. */
export function takeAcceptedShare(): SharedItems | null {
  const items = accepted;
  if (items === null) return null;
  accepted = null;
  emit();
  return items;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A number that changes whenever confirmed items arrive or are taken, for an effect to depend on. */
export function useAcceptedShareVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

/**
 * At unpair (lib/wipe.ts): the waiting id and any confirmed items go with the pairing. The files themselves are
 * in Cache Storage, which the wipe clears whole.
 */
export function forgetShares(): void {
  try {
    session()?.removeItem(PENDING_KEY);
  } catch {
    // A storage that refuses holds nothing either.
  }
  if (accepted !== null) {
    accepted = null;
    emit();
  }
}

/** Test helper: forget confirmed items. */
export function __resetAcceptedShare(): void {
  accepted = null;
  version = 0;
}
