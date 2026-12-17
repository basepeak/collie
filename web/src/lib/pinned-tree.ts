import { useSyncExternalStore } from "react";

// WHICH PINNED ROW SHOWS ITS TREE (fork). A pinned session that sits in a tree has a chevron that opens its whole
// tree under the pin (components/tree-nav.tsx `PaneTreeInline`). The Pinned section is an accordion: one pin at a
// time, so the store holds ONE row id (`paneRowKey`) or none. Per device and never synced, like the pins and the
// folds, and kept apart from the folds (lib/tree-fold.ts): opening a pin's tree never folds a list. A preference
// with no session content in it (lib/storage-keys.test.ts). It writes on the person's taps only.

const STORAGE_KEY = "collie:pinned-tree:v1";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // blocked / partitioned storage
  }
}

function load(): string | null {
  try {
    const raw = storage()?.getItem(STORAGE_KEY) ?? null;
    return raw !== null && raw.length > 0 && raw.length <= 512 ? raw : null;
  } catch {
    return null;
  }
}

let open: string | null = load();
const listeners = new Set<() => void>();

function save(next: string | null): void {
  open = next;
  try {
    if (next === null) storage()?.removeItem(STORAGE_KEY);
    else storage()?.setItem(STORAGE_KEY, next);
  } catch {
    // Quota or private mode. The in-memory choice still applies for this session.
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function current(): string | null {
  return open;
}

/** The row id of the pin whose tree is open on this device, or null. */
export function usePinnedTreeOpen(): string | null {
  return useSyncExternalStore(subscribe, current, () => null);
}

/** Open `id`'s tree and close any other (the accordion), or close it when it is the open one. */
export function togglePinnedTree(id: string): void {
  save(open === id ? null : id);
}

/** Test hook: close every pin's tree, in memory and in storage. */
export function __resetPinnedTree(): void {
  save(null);
}
