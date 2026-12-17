// Fork: the send time a program puts in front of each input for its model, `[Tue 15.12 11:15] ` (the assistant's
// src/stamp.ts). Only the display drops it; what the program stored is unchanged.

const SEND_STAMP = /^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{2}\.\d{2} \d{2}:\d{2}\] /;

/** `text` without one leading send stamp. Text that does not start with exactly one is returned as it is. */
export function withoutSendStamp(text: string): string {
  return text.replace(SEND_STAMP, "");
}
