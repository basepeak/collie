import { withoutSendStamp } from "./send-stamp";

describe("send stamp", () => {
  it("drops one leading stamp", () => {
    expect(withoutSendStamp("[Tue 15.12 11:15] run notes-digest now")).toBe("run notes-digest now");
    expect(withoutSendStamp("[Mon 14.12 22:51] [walky-talky wt_f0bpgl378kjg] from agent x")).toBe("[walky-talky wt_f0bpgl378kjg] from agent x");
  });

  it("leaves other text alone", () => {
    expect(withoutSendStamp("[walky-talky wt_f0bpgl378kjg] from agent x")).toBe("[walky-talky wt_f0bpgl378kjg] from agent x");
    expect(withoutSendStamp("see [Tue 15.12 11:15] later")).toBe("see [Tue 15.12 11:15] later");
    expect(withoutSendStamp("[Tue 15.12 11:15]no space")).toBe("[Tue 15.12 11:15]no space");
  });
});
