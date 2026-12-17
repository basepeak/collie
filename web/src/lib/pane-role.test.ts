import { describe, expect, it } from "vitest";

import { paneRole, TREE_ROLE_MAX } from "./pane-tree";
import type { AgentView } from "./types";

// THE ROLE PILL'S WORD (fork): the role a starter gave its child through `collie_role`, which the bridge carries on
// `relation.role`. The phone checks it again by the bridge's own rule, since a peer one release apart may differ.

const withRole = (role: string | undefined): Pick<AgentView, "relation"> =>
  role === undefined ? { relation: { parent: { paneId: "p" }, source: "tag" } } : { relation: { parent: { paneId: "p" }, source: "tag", role } };

describe("paneRole", () => {
  it("names the role a child carries, trimmed", () => {
    expect(paneRole(withRole("worker"))).toBe("worker");
    expect(paneRole(withRole("  code reviewer "))).toBe("code reviewer");
    expect(paneRole(withRole("Prüfer.2"))).toBe("Prüfer.2");
  });

  it("has none for a row with no relation or no role", () => {
    expect(paneRole({})).toBeNull();
    expect(paneRole(withRole(undefined))).toBeNull();
  });

  it("drops what the bridge would refuse: empty, too long, or a mark outside the rule", () => {
    expect(paneRole(withRole(""))).toBeNull();
    expect(paneRole(withRole("   "))).toBeNull();
    expect(paneRole(withRole("x".repeat(TREE_ROLE_MAX)))).toBe("x".repeat(TREE_ROLE_MAX));
    expect(paneRole(withRole("x".repeat(TREE_ROLE_MAX + 1)))).toBeNull();
    expect(paneRole(withRole("<b>boss</b>"))).toBeNull();
    expect(paneRole(withRole("lead\nworker"))).toBeNull();
  });
});
