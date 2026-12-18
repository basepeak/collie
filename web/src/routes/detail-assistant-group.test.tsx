import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listScope, ROOT_ROUTE_ID, type HomeData, type PaneData } from "@/lib/loaders";
import { internScope, scopeFromSearchParams, type Scope } from "@/lib/scope";
import { __resetSessionCards, noteSessionCards } from "@/lib/session-cards";
import type { AgentView, SessionSummary } from "@/lib/types";
import { DetailRoute } from "./detail";

// THE ASSISTANT NEVER MOVES THE GROUP (fork), through the real pane route: the round trip agent → assistant → up
// comes back to the group it left, and an agent opened under the assistant's group opens that agent, never the
// Dashboard.

vi.mock("@/components/agent-chat", () => ({
  AgentChat: ({ paneId, agent, onBackArrow }: { paneId: string; agent?: AgentView; onBackArrow?: () => void }) => (
    <>
      <div data-testid="chat">{`pane:${paneId}:${agent ? "live" : "gone"}`}</div>
      <button type="button" onClick={onBackArrow}>
        back
      </button>
    </>
  ),
}));
vi.mock("@/hooks/use-loading-stalled", () => ({ useLoadingStalled: () => false }));

const SESSIONS: SessionSummary[] = [
  { name: "default", isPrimary: true, reachable: true, agents: 1, working: 0, blocked: 0, kind: "terminal", mux: "herdr", caps: { paneGrid: true } },
  { name: "assistant", isPrimary: false, reachable: true, agents: 1, working: 0, blocked: 0, kind: "program", mux: "pi-durable", caps: { paneGrid: false } },
];

function pane(paneId: string, over: Partial<AgentView> = {}): AgentView {
  return { paneId, workspaceId: "w1", workspaceLabel: "w", workspaceNumber: 1, tabId: `${paneId}:t`, agent: "claude", status: "idle", cwd: "", focused: false, ...over };
}

// The machine's default view, as the root reads it on every screen but a terminal session's pane.
const CODEX = pane("w2:p1", { agent: "codex" });
const INBOX = pane("conv-1", { agent: "pi", session: "assistant" });

function home(scope: Scope): HomeData {
  return {
    bridge: "connected",
    agents: [CODEX, INBOX],
    shellPanes: [],
    workspaces: [],
    tabs: [],
    device: undefined,
    sessions: SESSIONS,
    servers: [],
    ts: 0,
    scope,
    viewAll: false,
    snoozedUntil: null,
    update: undefined,
    error: false,
    authError: false,
  };
}

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

function renderAt(entries: Array<string | { pathname: string; search?: string; state?: unknown }>, index?: number) {
  const router = createMemoryRouter(
    [
      {
        id: ROOT_ROUTE_ID,
        path: "/",
        // The root reads the default view on the program's pane (lib/loaders.ts `listScope`), the URL's elsewhere.
        loader: ({ request }) => home(listScope(internScope(scopeFromSearchParams(new URL(request.url).searchParams)), request.url)),
        element: (
          <>
            <Where />
            <Outlet />
          </>
        ),
        children: [
          { index: true, element: <div data-testid="home">HOME</div> },
          {
            path: "pane/:paneId",
            loader: ({ params, request }): PaneData => ({
              paneId: params.paneId ?? "",
              scope: internScope(scopeFromSearchParams(new URL(request.url).searchParams)),
              text: "",
              truncated: false,
              requestedLines: 600,
              revision: 0,
              error: false,
              authError: false,
            }),
            element: <DetailRoute />,
          },
        ],
      },
    ],
    { initialEntries: entries, initialIndex: index },
  );
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => noteSessionCards(SESSIONS, undefined));
afterEach(() => __resetSessionCards());

describe("the assistant and the group", () => {
  it("up from the assistant opened cold lands on the default list, not on the assistant's group", async () => {
    renderAt(["/pane/conv-1?s=assistant"]);
    expect(await screen.findByTestId("chat")).toHaveTextContent("pane:conv-1:live");
    await userEvent.click(screen.getByRole("button", { name: "back" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/));
  });

  it("round trip: the group the person left is the group up comes back to", async () => {
    // All sessions → an agent → the assistant (a sideways replace keeps `from`) → up.
    const router = renderAt(["/?all=1", { pathname: "/pane/w2%3Ap1", state: { from: "/?all=1" } }], 1);
    expect(await screen.findByTestId("chat")).toHaveTextContent("pane:w2:p1:live");
    await act(async () => {
      await router.navigate("/pane/conv-1?s=assistant", { replace: true, state: { from: "/?all=1" } });
    });
    expect(await screen.findByTestId("chat")).toHaveTextContent("pane:conv-1:live");
    await userEvent.click(screen.getByRole("button", { name: "back" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/?all=1"));
  });

  it("a tap on an agent under the assistant's group opens that agent, never the Dashboard", async () => {
    renderAt(["/?s=assistant", "/pane/w2%3Ap1?s=assistant"], 1);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/pane\/w2(%3A|:)p1$/));
    expect(screen.getByTestId("chat")).toHaveTextContent("pane:w2:p1:live");
    expect(screen.queryByTestId("home")).toBeNull();
  });
});
