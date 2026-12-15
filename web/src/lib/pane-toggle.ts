// THE ONE-TAP TOGGLE between the assistant and the agents (fork: basepeak).
//
// From an agent's pane the toggle opens the assistant: the program pane this device opened last, else the first
// program pane in the list. From a program pane it opens the agent pane this device opened last. So one tap goes
// to the assistant and one tap comes back, whichever agent the person was in. "Opened last" is
// lib/recent-panes.ts, written when a pane is shown, so the toggle never disagrees with what was on screen.
//
// Pure: the caller says which panes are program panes (lib/session-cards.ts `isProgramSession`).

import { paneRowKey } from "./hosts";
import { MAX_RECENT, recentLivePanes, type RecentPane } from "./recent-panes";
import type { AgentView } from "./types";

export interface PaneToggle {
  pane: AgentView;
  /** True when the toggle opens the assistant (a program pane), false when it goes back to an agent. */
  toAssistant: boolean;
}

export function paneToggleTarget(input: {
  here: AgentView | undefined;
  panes: readonly AgentView[];
  recent: readonly RecentPane[];
  isProgram: (pane: AgentView) => boolean;
}): PaneToggle | null {
  const { here, panes, recent, isProgram } = input;
  if (here === undefined) return null;
  const hereKey = paneRowKey(here);
  const fromProgram = isProgram(here);
  const recentPanes = recentLivePanes({ recent, panes, hereKey, limit: MAX_RECENT });
  const wanted = (pane: AgentView) => paneRowKey(pane) !== hereKey && isProgram(pane) !== fromProgram;
  const pane = recentPanes.find(wanted) ?? (fromProgram ? undefined : panes.find(wanted));
  return pane === undefined ? null : { pane, toAssistant: !fromProgram };
}
