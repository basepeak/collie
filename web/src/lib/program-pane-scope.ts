// THE ASSISTANT NEVER MOVES THE GROUP (fork). A durable program's pane (the assistant) is addressed in its own session
// (`?s=assistant`), but the lists around it read the machine's default view (lib/loaders.ts `listScope`). Two things
// used to leak that address into the lists:
//
//   - Up from such a pane went to the home of the PANE's session, `/?s=assistant`, so the group picker switched to
//     the assistant's group, and an agent opened from there carried `?s=assistant` and missed.
//   - A pane opened under the program's session that is not the program's (an agent row, a pin, a stale link) was
//     read as a screenless program pane, or not found at all and bounced to the Dashboard.
//
// So the way up from a program pane is the LIST's home, stepping back onto whatever home the person came from (any
// group, a widened list too), and a pane the lists place in another session is re-addressed there, sideways.
//
// Pure: the caller hands in the route's two scopes and the lists.

import { homePath } from "./nav";
import { findPane, paneScope } from "./hosts";
import { scopeKey, type Scope } from "./scope";
import type { AgentView, ServerSummary, SessionSummary } from "./types";

/** True when the lists read another view than the pane's address: the pane is a program's, the lists the machine's. */
export function listsReadElsewhere(scope: Scope, listScope: Scope): boolean {
  return scopeKey(scope) !== scopeKey(listScope);
}

/** The home a pane's way up lands on: the lists' home when they read another view, else the pane's own. */
export function paneHome(scope: Scope, listScope: Scope): string {
  return homePath(listsReadElsewhere(scope, listScope) ? listScope : scope);
}

/**
 * The address the lists give this pane, when it is not the one the URL names, else null. Only asked while the lists
 * read another view: a program's own pane is listed under its own session there, so it is never re-addressed.
 */
export function strayPaneScope(input: {
  paneId: string;
  scope: Scope;
  listScope: Scope;
  panes: readonly AgentView[];
  servers: readonly ServerSummary[] | undefined;
  sessions: readonly SessionSummary[] | undefined;
}): Scope | null {
  const { paneId, scope, listScope, panes, servers, sessions } = input;
  if (!listsReadElsewhere(scope, listScope)) return null;
  const listed = findPane(panes, paneId, listScope, servers, sessions);
  if (listed === undefined) return null;
  const own = paneScope(listScope, listed, servers, sessions);
  return scopeKey(own) === scopeKey(scope) ? null : own;
}
