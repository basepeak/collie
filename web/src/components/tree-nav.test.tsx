import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TreeNavSheet } from "./tree-nav";
import { hasRelatives, treeRelatives, type TreeRelatives } from "@/lib/pane-tree";
import type { AgentView } from "@/lib/types";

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

//   lead
//   ├ left      (folded: its helper waits for you)
//   │ └ left-helper
//   ├ me        (the open pane)
//   │ ├ kid-one
//   │ └ kid-two
//   └ right
//   elsewhere   (another tree)
const lead = pane("lead");
const left = pane("left", "lead");
const leftHelper = pane("left-helper", "left", { status: "blocked" });
const me = pane("me", "lead", { relation: { parent: { paneId: "lead" }, source: "tag", role: "worker" } });
const kidOne = pane("kid-one", "me");
const kidTwo = pane("kid-two", "me");
const right = pane("right", "lead");
const elsewhere = pane("elsewhere");
const ALL = [lead, left, leftHelper, me, kidOne, kidTwo, right, elsewhere, pane("other-kid", "elsewhere")];
const RELATIVES = treeRelatives(ALL, me);

function sheet(onMove = vi.fn(), onClose = vi.fn(), relatives: TreeRelatives = RELATIVES) {
  render(<TreeNavSheet open onClose={onClose} all={ALL} pane={me} relatives={relatives} onMove={onMove} />);
  return { onMove, onClose, tree: screen.getByRole("list", { name: "The tree" }) };
}

const rowNames = (tree: HTMLElement) =>
  within(tree)
    .getAllByRole("listitem")
    .map((item) => item.querySelector("[data-slot=tree-sheet-row] .truncate")?.textContent);

describe("TreeNavSheet: the whole tree the pane belongs to", () => {
  it("draws the tree from its root, the way down to the pane open and other branches folded", () => {
    const { tree } = sheet();
    const names = rowNames(tree);
    expect(names).toEqual(["lead", "left", "me", "kid-one", "kid-two", "right"]);
    // Another tree stays out.
    expect(within(tree).queryByText("elsewhere")).toBeNull();
  });

  it("marks the open pane and shows its role", () => {
    const { tree } = sheet();
    const here = within(tree).getByRole("button", { current: true });
    expect(here).toHaveTextContent("me");
    expect(here).toHaveTextContent("worker");
  });

  it("counts what a folded branch hides and what waits in it, and opens it on the chevron", async () => {
    const user = userEvent.setup();
    const { tree } = sheet();
    const leftRow = within(tree).getByRole("button", { name: /^left/ });
    expect(leftRow).toHaveTextContent("+1");
    expect(within(tree).queryByText("left-helper")).toBeNull();
    await user.click(within(tree).getByRole("button", { name: /Expand left/ }));
    expect(within(tree).getByText("left-helper")).toBeInTheDocument();
    await user.click(within(tree).getByRole("button", { name: /Collapse me/ }));
    expect(within(tree).queryByText("kid-one")).toBeNull();
  });

  it("opens a row's pane on a tap, and closes on the open pane's own row", async () => {
    const user = userEvent.setup();
    const { tree, onMove, onClose } = sheet();
    await user.click(within(tree).getByRole("button", { name: /^right/ }));
    expect(onMove).toHaveBeenCalledWith(right);
    await user.click(within(tree).getByRole("button", { current: true }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("TreeNavSheet: the four moves keep their keys", () => {
  it("offers up, previous, next and first child, each with its shortcut action", async () => {
    const user = userEvent.setup();
    const { onMove } = sheet();
    const moves = screen.getByRole("group", { name: "Moves" });
    const action = (name: RegExp) => within(moves).getByRole("button", { name }).getAttribute("data-shortcut-action");
    expect(action(/Up to lead/)).toBe("tree_parent");
    expect(action(/Previous: left/)).toBe("tree_previous");
    expect(action(/Next: right/)).toBe("tree_next");
    expect(action(/Down to kid-one/)).toBe("tree_first_child");
    await user.click(within(moves).getByRole("button", { name: /Down to kid-one/ }));
    expect(onMove).toHaveBeenCalledWith(kidOne);
  });

  it("leaves out a move the pane does not have", () => {
    sheet(vi.fn(), vi.fn(), { ...RELATIVES, previous: null, children: [] });
    const moves = screen.getByRole("group", { name: "Moves" });
    expect(within(moves).queryByRole("button", { name: /Previous/ })).toBeNull();
    expect(within(moves).queryByRole("button", { name: /Down to/ })).toBeNull();
  });

  it("offers the tree only to a pane with a relative", () => {
    const none: TreeRelatives = { parent: null, previous: null, next: null, children: [] };
    expect(hasRelatives(none)).toBe(false);
    expect(hasRelatives({ ...none, next: right })).toBe(true);
  });
});
