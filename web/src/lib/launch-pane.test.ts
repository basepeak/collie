import { afterEach, describe, expect, it } from "vitest";

import { currentLaunch, isLaunchHere, launchRedirect, setLaunch, shortcutRedirect } from "./launch-pane";

// THE SESSION A COLD START OPENS (fork): only a pane path the app made, and only on the first load of a tab at
// the Dashboard's own address.

afterEach(() => setLaunch(null));

describe("setLaunch and currentLaunch", () => {
  it("keeps a pane path and forgets it on null", () => {
    setLaunch("/pane/conv-1?s=assistant");
    expect(currentLaunch()).toBe("/pane/conv-1?s=assistant");
    setLaunch(null);
    expect(currentLaunch()).toBeNull();
  });

  it("refuses what is not a pane path the app made", () => {
    for (const bad of ["https://evil.example/pane/x", "//evil.example/pane/x", "/settings", "/pane/../settings", "/pane/a/b", "pane/x"]) {
      setLaunch(bad);
      expect(currentLaunch()).toBeNull();
    }
  });
});

describe("launchRedirect", () => {
  const stored = "/pane/conv-1?s=assistant";
  it("opens the stored session on a cold start at the Dashboard's address, under the mount", () => {
    expect(launchRedirect({ pathname: "/", search: "" }, "/", false, stored)).toBe("/pane/conv-1?s=assistant");
    expect(launchRedirect({ pathname: "/collie/", search: "" }, "/collie/", false, stored)).toBe("/collie/pane/conv-1?s=assistant");
    expect(launchRedirect({ pathname: "/collie", search: "" }, "/collie/", false, stored)).toBe("/collie/pane/conv-1?s=assistant");
  });

  it("stays on a reload, a query, another path, or with nothing stored", () => {
    expect(launchRedirect({ pathname: "/", search: "" }, "/", true, stored)).toBeNull();
    expect(launchRedirect({ pathname: "/", search: "?all=1" }, "/", false, stored)).toBeNull();
    expect(launchRedirect({ pathname: "/settings", search: "" }, "/", false, stored)).toBeNull();
    expect(launchRedirect({ pathname: "/", search: "" }, "/", false, null)).toBeNull();
  });
});

describe("shortcutRedirect (the installed app's long-press shortcut)", () => {
  it("opens the launch session from ?launch=1, even in a tab that booted, and the Dashboard with none set", () => {
    expect(shortcutRedirect({ pathname: "/", search: "?launch=1" }, "/", "/pane/conv-1?s=assistant")).toBe("/pane/conv-1?s=assistant");
    expect(shortcutRedirect({ pathname: "/collie/", search: "?launch=1" }, "/collie/", "/pane/conv-1")).toBe("/collie/pane/conv-1");
    expect(shortcutRedirect({ pathname: "/", search: "?launch=1" }, "/", null)).toBe("/");
  });

  it("leaves every other address alone", () => {
    expect(shortcutRedirect({ pathname: "/", search: "" }, "/", "/pane/x")).toBeNull();
    expect(shortcutRedirect({ pathname: "/settings", search: "?launch=1" }, "/", "/pane/x")).toBeNull();
  });
});

describe("isLaunchHere", () => {
  it("is true only on the launch session's own path and query", () => {
    expect(isLaunchHere("/pane/conv-1?s=assistant", "/pane/conv-1", "?s=assistant")).toBe(true);
    expect(isLaunchHere("/pane/conv-1?s=assistant", "/pane/conv-1", "")).toBe(false);
    expect(isLaunchHere("/pane/conv-1?s=assistant", "/", "")).toBe(false);
  });
});
