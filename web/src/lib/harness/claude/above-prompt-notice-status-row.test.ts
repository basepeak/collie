import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parseAnsi } from "../../ansi";
import { splitLines, type StyledLine } from "../../blocks";
import { requireProfile } from "../../surface/profile";
import { readScreen } from "../../../test/surface-corpus";
import { claudeAdapter, claudeBuildBlocks } from "./index";

// Claude Code's right-aligned status row between a Heads up notice and the box is built from pieces joined
// by ` · `: an update row, the `/clear` hint, a running `/loop`. A row of known pieces keeps the box live,
// whatever their mix; a row with any other piece still fails closed (issue 927).

const PANES = join(import.meta.dirname, "..", "..", "..", "fixtures", "panes");
const lines = (name: string): StyledLine[] => splitLines(parseAnsi(readFileSync(join(PANES, name), "utf8")));
const GAPS = requireProfile("claude").idle?.noticeGaps ?? [];
const gapMatches = (line: string): boolean => GAPS.some((gap) => new RegExp(gap, "u").test(line));

function expectLiveNotice(rows: StyledLine[]): void {
  expect(readScreen(rows, "claude", requireProfile("claude").idle).surface).toMatchObject({ modal: "none", composer: "empty" });
  expect(claudeAdapter.composerReady?.(rows)).toBe(true);
  const card = claudeBuildBlocks(rows).find((b) => b.kind === "menu");
  if (card?.kind !== "menu") throw new Error("no menu");
  expect(card.menu.actions.map((a) => a.keys[0])).toEqual(["1", "2", "0"]);
  expect(card.menu.liveBox).toBeDefined();
}

describe("a status row of known pieces between the notice and the box", () => {
  // Captured 2026-12-17: a Homebrew install of Claude Code offers its update as a command to run.
  it("keeps the box live under the notice over `Update available · run brew upgrade claude-code`", () => {
    expectLiveNotice(lines("claude--heads-up-update-available--w139.txt"));
  });

  // Derived from the screen's shape in issue 927 (Claude Code 2.1.346, macOS): a running `/loop` before the
  // update row, and the head row drawn with its star cell blank.
  it("keeps the box live under the notice over a running `/loop` and the update row (issue 927)", () => {
    expectLiveNotice(lines("claude--v2346-heads-up-loop-status--w123.txt"));
  });

  const pad = (text: string): string => `${" ".repeat(40)}${text}`;
  for (const line of [
    pad("Update available · run brew upgrade claude-code"),
    pad("Update available · run claude update"),
    pad("Update available · run npm i -g @anthropic-ai/claude-code"),
    pad("new task? /clear to save 358.7k tokens · Update available · run brew upgrade claude-code"),
    pad("◎ /loop active (9m) · ✔ Update installed · /restart to apply"),
    pad("◎ /loop active (12m)"),
    pad("✔ Update installed · Restart to update"),
    pad("new task? /clear to save 12k tokens · ✔ Update installed · /restart to apply"),
    "new task? /clear to save 900 tokens",
  ]) {
    it(`the claude profile's gap matches ${JSON.stringify(line.trim())}`, () => {
      expect(gapMatches(line)).toBe(true);
    });
  }
  for (const line of [
    pad("Update available · run the build"),
    pad("Update available · run brew upgrade claude-code · 1: Yes"),
    pad("◎ /loop active (9m) · run the build"),
    pad("◎ /loop active (9m) ·"),
    pad("· ✔ Update installed · /restart to apply"),
    "  1: Learn more   2: Knew this already   0: Dismiss",
    pad("Update available · run rm -rf /"),
  ]) {
    it(`the claude profile's gap does not match ${JSON.stringify(line.trim())}`, () => {
      expect(gapMatches(line)).toBe(false);
    });
  }
});
