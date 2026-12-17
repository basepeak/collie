// Fork: an agent's WalkyTalky report as the assistant hands it to its model, `From <address> (<wt_id>): ` and the body
// inside an `<untrusted-<hex> source="walky <address>">` wrapper (the assistant's src/dispatch.ts). The wrapper is for the
// model; the person reads the sender and the body. Display only: the program's stored text is unchanged.

const REPORT = /^From (\S+) \((wt_[a-z0-9]{12})\): <untrusted-([0-9a-f]+) source="walky [^"\n]*">\n?([\s\S]*?)\n?<\/untrusted-\3>\s*$/;

export interface ReportTurn {
  /** The sender's walky address, as the program wrote it. */
  from: string;
  id: string;
  /** The text inside the wrapper. */
  body: string;
}

export function parseReportTurn(text: string): ReportTurn | null {
  const m = REPORT.exec(text);
  return m === null ? null : { from: m[1]!, id: m[2]!, body: m[4]! };
}
