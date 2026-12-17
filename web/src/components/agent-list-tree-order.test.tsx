import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AgentList } from "./agent-list";
import { paneRowKey } from "@/lib/hosts";
import { currentPins, setPinned } from "@/lib/pins";
import { __resetTreeFolds, currentFolds } from "@/lib/tree-fold";
import type { AgentView } from "@/lib/types";

// THE TREE ORDER on the dashboard (fork, on top of ADR 0204): one list under one heading, each child under the
// pane that started it in ANY space, from the parent the bridge resolved; offered only while a row has a parent.

function agent(paneId: string, workspaceNumber: number, parent?: string): AgentView {
  const view: AgentView = {
    paneId,
    workspaceId: `w${workspaceNumber}`,
    workspaceLabel: `space ${workspaceNumber}`,
    workspaceNumber,
    tabId: `w${workspaceNumber}:t1`,
    agent: "claude",
    status: "idle",
    cwd: "/home/k/proj",
    focused: false,
    sessionName: paneId,
  };
  if (parent !== undefined) view.relation = { parent: { paneId: parent }, source: "tag", role: "worker" };
  return view;
}

const headings = () => screen.getAllByRole("heading").map((el) => el.textContent?.toLowerCase() ?? "");
const rowButtons = () =>
  screen
    .getAllByRole("button")
    .filter((b) => b.closest("section") !== null && b.dataset.slot !== "tree-toggle" && b.dataset.slot !== "started-by" && b.closest("[data-slot=fold-summary]") === null);
const nested = (row: HTMLElement) => row.closest("[data-slot=tree-row]")?.hasAttribute("data-nested") ?? false;
const startedBy = () => document.querySelectorAll("[data-slot=started-by]").length;

describe("AgentList — the tree order", () => {
  // Place order draws these in workspace order and nests only inside one space, so every child here, each in
  // its own space, would stay flat with a "Started by" line.
  const herd = [agent("plain", 1), agent("worker-a", 2, "coord-p"), agent("coord", 3), agent("worker-b", 4, "coord-p"), agent("review", 5, "wa-p")];
  // The bridge names parents by pane id: give the coordinator and worker-a the ids the children point at.
  herd[2]!.paneId = "coord-p";
  herd[1]!.paneId = "wa-p";
  const NAMES = ["plain", "worker-a", "coord", "worker-b", "review"];
  const names = () => rowButtons().map((b) => NAMES.find((n) => within(b).queryByText(n) !== null));
  const props = { onOpen: vi.fn(), onOrderChange: vi.fn() };

  it("draws each child under its starter across spaces, the panes in no tree last, under one heading", () => {
    render(<AgentList agents={herd} {...props} order="tree" />);
    expect(headings()).toEqual(["who started whom(5)"]);
    expect(names()).toEqual(["coord", "worker-a", "review", "worker-b", "plain"]);
    const [coord, workerA, review, , plain] = rowButtons();
    expect(nested(plain!)).toBe(false);
    expect(nested(coord!)).toBe(false);
    expect(nested(workerA!)).toBe(true);
    expect(nested(review!)).toBe(true);
    expect(startedBy()).toBe(0);
  });

  it("leaves the place order to upstream: there a child in another space keeps its place with a Started by line", () => {
    render(<AgentList agents={herd} {...props} order="place" />);
    expect(rowButtons().some(nested)).toBe(false);
    expect(startedBy()).toBe(3);
  });

  it("offers Tree in the select only while a row has a parent among the rows", async () => {
    const user = userEvent.setup();
    const onOrderChange = vi.fn();
    const { rerender } = render(<AgentList agents={herd} onOpen={vi.fn()} order="place" onOrderChange={onOrderChange} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Pane order" }), "tree");
    expect(onOrderChange).toHaveBeenCalledWith("tree");

    const flat = herd.map((a) => agent(a.sessionName ?? a.paneId, a.workspaceNumber));
    rerender(<AgentList agents={flat} onOpen={vi.fn()} order="place" onOrderChange={onOrderChange} />);
    expect(within(screen.getByRole("combobox", { name: "Pane order" })).queryByRole("option", { name: "Tree" })).toBeNull();
  });

  it("keeps a chosen Tree in the select after the last tree is gone, drawn flat in place order", () => {
    const flat = herd.map((a) => agent(a.sessionName ?? a.paneId, a.workspaceNumber));
    render(<AgentList agents={flat} {...props} order="tree" />);
    expect(within(screen.getByRole("combobox", { name: "Pane order" })).getByRole("option", { name: "Tree" })).toBeInTheDocument();
    expect(names()).toEqual(["plain", "worker-a", "coord", "worker-b", "review"]);
  });
});

describe("AgentList — the role pill in a nesting list", () => {
  // Two children of one coordinator, both in its space so the place order nests them too, and one in another space.
  const herd = [agent("boss", 1), agent("builder", 1, "boss"), agent("checker", 1, "boss"), agent("far", 2, "boss"), agent("lone", 3)];
  herd[1]!.relation!.role = "builder role";
  herd[2]!.relation!.role = "<b>bad</b>";
  herd[3]!.relation!.role = "scout";
  const pills = () => [...document.querySelectorAll("[data-slot=pane-badge]")].map((el) => el.textContent);
  const props = { onOpen: vi.fn(), onOrderChange: vi.fn() };

  it("draws the role beside a child's name in the tree order, and drops one the bridge would refuse", () => {
    render(<AgentList agents={herd} {...props} order="tree" />);
    expect(pills()).toEqual(["builder role", "scout"]);
    const builder = rowButtons().find((b) => within(b).queryByText("builder") !== null)!;
    expect(within(builder).getByText("builder role")).toBeInTheDocument();
  });

  it("draws it in the place order on a nested child and on a child with a Started by line", () => {
    render(<AgentList agents={herd} {...props} order="place" />);
    expect(pills()).toEqual(["builder role", "scout"]);
  });

  it("draws none on a row outside any tree, and none in a flat order", () => {
    render(<AgentList agents={herd} {...props} order="activity" />);
    expect(pills()).toEqual([]);
  });
});

describe("AgentList — the tree order keeps pinned panes in the tree", () => {
  const herd = [agent("kilo", 1), agent("lima", 1, "kilo"), agent("mike", 1, "kilo"), agent("november", 2, "lima"), agent("oscar", 3)];
  const pinned = (...ids: string[]) => {
    let now = 0;
    for (const id of ids) setPinned(herd.find((a) => a.paneId === id)!, true, herd, ++now);
    return currentPins();
  };
  afterEach(() => {
    for (const a of herd) setPinned(a, false, herd);
  });

  it("draws a pinned child in Pinned and again in its place under its starter, with one DOM id per row", () => {
    render(<AgentList agents={herd} onOpen={vi.fn()} order="tree" onOrderChange={vi.fn()} pins={pinned("lima", "mike")} />);
    const tree = screen.getByRole("heading", { name: /who started whom/i }).closest("section")!;
    const rows = within(tree)
      .getAllByRole("button")
      .filter((b) => b.closest("section") === tree && b.dataset.slot !== "tree-toggle");
    const order = rows.map((b) => ["kilo", "lima", "mike", "november", "oscar"].find((n) => within(b).queryByText(n) !== null));
    expect(order).toEqual(["kilo", "lima", "november", "mike", "oscar"]);
    expect(nested(rows[1]!)).toBe(true);
    const ids = [...document.querySelectorAll("[id^=pane-row-]")].map((el) => el.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("AgentList — folding branches in the tree order", () => {
  const herd = [agent("papa", 1), agent("quebec", 1, "papa"), agent("romeo", 2, "quebec"), agent("sierra", 3, "papa"), agent("tango", 4)];
  herd[2]!.status = "blocked";
  const NAMES = ["papa", "quebec", "romeo", "sierra", "tango"];
  const shown = () => rowButtons().map((b) => NAMES.find((n) => within(b).queryByText(n) !== null));
  const toggle = (name: string) => screen.getByRole("button", { name: new RegExp(`^(Collapse|Expand) ${name}$`) });
  afterEach(() => __resetTreeFolds());

  it("puts a toggle on each row that starts a branch, and folds one to its starter", async () => {
    const user = userEvent.setup();
    render(<AgentList agents={herd} onOpen={vi.fn()} order="tree" onOrderChange={vi.fn()} />);
    expect(
      screen
        .getAllByRole("button")
        .filter((b) => b.dataset.slot === "tree-toggle")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Collapse papa", "Collapse quebec"]);
    await user.click(toggle("papa"));
    expect(shown()).toEqual(["papa", "tango"]);
    expect(document.querySelector("[data-slot=fold-summary]")).toHaveTextContent("+3");
    expect(currentFolds().has(paneRowKey(herd[0]!))).toBe(true);
  });

  it("opening a branch opens the folded branches down to the session that waits", async () => {
    const user = userEvent.setup();
    render(<AgentList agents={herd} onOpen={vi.fn()} order="tree" onOrderChange={vi.fn()} />);
    await user.click(toggle("quebec"));
    await user.click(toggle("papa"));
    expect(shown()).toEqual(["papa", "tango"]);
    await user.click(toggle("papa"));
    expect(shown()).toEqual(["papa", "quebec", "romeo", "sierra", "tango"]);
    expect(currentFolds().size).toBe(0);
  });

  it("leaves a folded branch with nothing waiting folded", async () => {
    const user = userEvent.setup();
    const calm = herd.map((a) => ({ ...a, status: "idle" as const }));
    render(<AgentList agents={calm} onOpen={vi.fn()} order="tree" onOrderChange={vi.fn()} />);
    await user.click(toggle("quebec"));
    await user.click(toggle("papa"));
    await user.click(toggle("papa"));
    expect(shown()).toEqual(["papa", "quebec", "sierra", "tango"]);
    expect(currentFolds().has(paneRowKey(herd[1]!))).toBe(true);
  });
});
