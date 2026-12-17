import { parseReportTurn } from "./report-turn";

describe("report turn", () => {
  it("reads the sender and the body out of the assistant's wrapper", () => {
    const text = 'From tknb/w3A:p3#0298 (wt_nkgsygbc5m0h): <untrusted-4de46db95e1f source="walky tknb/w3A:p3#0298">\nSubject: QA\nbody line\n</untrusted-4de46db95e1f>';
    expect(parseReportTurn(text)).toEqual({ from: "tknb/w3A:p3#0298", id: "wt_nkgsygbc5m0h", body: "Subject: QA\nbody line" });
  });

  it("leaves anything else alone, a mismatched closing tag too", () => {
    expect(parseReportTurn("From me: hello")).toBeNull();
    expect(parseReportTurn('From a/b (wt_nkgsygbc5m0h): <untrusted-aa source="walky a/b">x</untrusted-bb>')).toBeNull();
  });
});
