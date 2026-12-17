import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PinnedTreeRow } from "./pinned-tree-row";
import { paneRowKey } from "@/lib/hosts";
import { __resetPinnedTree } from "@/lib/pinned-tree";
import type { AgentView } from "@/lib/types";

// A pinned row's tree (fork): a chevron beside a pin that sits in a tree opens the whole tree under it, one pin at a
// time, closed by default, and remembered per device apart from the list folds.

function pane(paneId: string, parent?: string, over: Partial<AgentView> = {}): AgentView {
  const view: AgentView = {
    paneId,
    workspaceId: "w1",
    workspaceLabel: "work",
    workspaceNumber: 1,
    tabId: "w1:t1",
    agent: "claude",
    status: "idle",
    cwd: "/srv/work",
    focused: false,
    sessionName: paneId,
    ...over,
  };
  if (parent !== undefined) view.relation = { parent: { paneId: parent }, source: "tag", ...over.relation };
  return view;
}

//   lead ── worker (role "review") ── helper
//   other ── other-kid
//   loner (no tree)
const lead = pane("lead");
const worker = pane("worker", "lead", { relation: { parent: { paneId: "lead" }, source: "tag", role: "review" } });
const helper = pane("helper", "worker");
const other = pane("other");
const otherKid = pane("other-kid", "other");
const loner = pane("loner");
const ALL = [lead, worker, helper, other, otherKid, loner];

function Pinned({ pins, onOpen = vi.fn() }: { pins: AgentView[]; onOpen?: (p: AgentView) => void }) {
  return (
    <section aria-label="Pinned">
      {pins.map((p) => (
        <PinnedTreeRow key={paneRowKey(p)} pane={p} all={ALL} gutter onOpen={onOpen}>
          <button type="button">{`row ${p.paneId}`}</button>
        </PinnedTreeRow>
      ))}
    </section>
  );
}

beforeEach(() => __resetPinnedTree());

describe("PinnedTreeRow", () => {
  it("is closed by default, and a pin outside any tree has no chevron", () => {
    render(<Pinned pins={[worker, loner]} />);
    expect(screen.getByRole("button", { name: "Show the tree of worker" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /tree of loner/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "The tree" })).toBeNull();
  });

  it("opens the whole tree from its root, the pin marked with its role, and a tap opens a pane", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Pinned pins={[worker]} onOpen={onOpen} />);
    await user.click(screen.getByRole("button", { name: "Show the tree of worker" }));
    const tree = screen.getByRole("list", { name: "The tree" });
    expect(within(tree).getAllByRole("listitem").map((li) => li.querySelector(".truncate")?.textContent)).toEqual(["lead", "worker", "helper"]);
    const here = within(tree).getByRole("button", { current: true });
    expect(here).toHaveTextContent("worker");
    expect(here).toHaveTextContent("review");
    await user.click(within(tree).getByRole("button", { name: /^helper/ }));
    expect(onOpen).toHaveBeenCalledWith(helper);
  });

  it("is an accordion: opening one pin's tree closes the other's", async () => {
    const user = userEvent.setup();
    render(<Pinned pins={[worker, other]} />);
    await user.click(screen.getByRole("button", { name: "Show the tree of worker" }));
    expect(screen.getAllByRole("list", { name: "The tree" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Show the tree of other" }));
    const trees = screen.getAllByRole("list", { name: "The tree" });
    expect(trees).toHaveLength(1);
    expect(within(trees[0]!).getByText("other-kid")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the tree of worker" })).toHaveAttribute("aria-expanded", "false");
    // A second tap closes it again.
    await user.click(screen.getByRole("button", { name: "Hide the tree of other" }));
    expect(screen.queryByRole("list", { name: "The tree" })).toBeNull();
  });

  it("keeps the open pin on this device, in its own key and not in the list folds", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Pinned pins={[worker]} />);
    await user.click(screen.getByRole("button", { name: "Show the tree of worker" }));
    expect(localStorage.getItem("collie:pinned-tree:v1")).toBe(paneRowKey(worker));
    expect(localStorage.getItem("collie:tree-fold:v1")).toBeNull();
    unmount();
    render(<Pinned pins={[worker]} />);
    expect(screen.getByRole("list", { name: "The tree" })).toBeInTheDocument();
  });
});
