// THE SESSION THE APP OPENS ON LAUNCH (fork). A device may name one session, from its row's menu, that a cold
// start opens in place of the Dashboard: the operator's Inbox with a durable agent, for example. It is this
// device's choice, kept in localStorage like the pins (lib/pins.ts), and only ever a pane path the app made
// itself (lib/nav.ts `panePath`).
//
// ONLY A COLD START. The app goes there when this tab opens it for the first time at the Dashboard's own
// address with no query: a launch from the home screen or a new tab. A reload, a link to anywhere else, a
// notification and every later visit to the Dashboard in the same tab stay where they are.
import { useSyncExternalStore } from "react";

import { BOOTED_KEY } from "./nav-entry";

const STORAGE_KEY = "collie:launch:v1";
/** A path the app made: `/pane/<id>` and an optional query, never a scheme, a host or `..`. */
const PANE_PATH = /^\/pane\/[^/?#\\]+(?:\?[^#\\]*)?$/u;

type Listener = () => void;
const listeners = new Set<Listener>();

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The stored launch path, or null when none is set or what is stored does not read. */
export function currentLaunch(): string | null {
  try {
    const raw = storage()?.getItem(STORAGE_KEY) ?? null;
    return raw !== null && PANE_PATH.test(raw) && !raw.includes("..") ? raw : null;
  } catch {
    return null;
  }
}

/** Name the path a cold start opens, or forget it with null. A path that is not a pane path is refused. */
export function setLaunch(path: string | null): void {
  try {
    if (path === null) storage()?.removeItem(STORAGE_KEY);
    else if (PANE_PATH.test(path) && !path.includes("..")) storage()?.setItem(STORAGE_KEY, path);
  } catch {
    // A locked-down storage: the choice is not kept, and the app opens the Dashboard as before.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reactive read of the launch path. */
export function useLaunch(): string | null {
  return useSyncExternalStore(subscribe, currentLaunch, () => null);
}

/**
 * Where a cold start goes instead of the Dashboard, as a full path under `base`, or null to stay. `booted`
 * says this tab opened the app before (lib/nav-entry.ts `BOOTED_KEY`), which makes this load a reload.
 */
export function launchRedirect(location: { pathname: string; search: string }, base: string, booted: boolean, stored: string | null): string | null {
  if (booted || stored === null || location.search !== "") return null;
  const root = base.endsWith("/") ? base : `${base}/`;
  if (location.pathname !== root && `${location.pathname}/` !== root) return null;
  return `${root}${stored.slice(1)}`;
}

/** The query the installed app's shortcut opens (vite.config.ts `shortcuts`): the launch session, whatever the tab saw before. */
export const LAUNCH_QUERY = "?launch=1";

/**
 * Where the shortcut's address goes: the launch session under `base`, or the Dashboard when none is set. Null for
 * any other address.
 */
export function shortcutRedirect(location: { pathname: string; search: string }, base: string, stored: string | null): string | null {
  if (location.search !== LAUNCH_QUERY) return null;
  const root = base.endsWith("/") ? base : `${base}/`;
  if (location.pathname !== root && `${location.pathname}/` !== root) return null;
  return stored === null ? root : `${root}${stored.slice(1)}`;
}

/** Whether the screen shows the launch session already (router-relative path and query). */
export function isLaunchHere(launch: string, pathname: string, search: string): boolean {
  return `${pathname}${search}` === launch;
}

/** At boot, before the router reads the address: open the launch session on a cold start or from the shortcut. */
export function applyLaunch(base: string): void {
  let booted = false;
  try {
    booted = globalThis.sessionStorage?.getItem(BOOTED_KEY) === "1";
  } catch {
    booted = true;
  }
  const stored = currentLaunch();
  const to = shortcutRedirect(globalThis.location, base, stored) ?? launchRedirect(globalThis.location, base, booted, stored);
  if (to !== null) globalThis.history.replaceState(null, "", to);
}
