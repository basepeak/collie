# 0205: A durable agent takes a walky message whole, through its program driver

- **Status:** Accepted (fork: basepeak/collie)
- **Date:** 2026-12-04
- **Trail:** the request from the operator's durable assistant (Pi Durable with `@colliepwa/durable-sdk`)
  to be a WalkyTalky partner of the agents it starts, which proposed the other road: a read operation on
  the durable wire that the program calls for the body. Files: `bridge/walky/program-road.ts`,
  `bridge/walky/deliver.ts`, `bridge/walky/types.ts` (`formatProgram`), `bridge/index.ts` (`walkyRawPanes`,
  `walkyHost`), and the tests `bridge/walky/deliver-program.test.ts`.

## Context

A durable agent ([ADR 0146](./0146-a-durable-agent-is-a-session-with-no-screen-that-acts-by-id.md)) is a
session with no screen. Its panes are listed by `collie walky who` with an address, but delivery typed only
into a Send Protocol, so every message to a durable pane ended `inbox-only: no terminal`, in an inbox the
program has no way to read: it has no terminal to run `collie walky inbox` in.

An agent's message into a terminal types one line and no body. The body reaches the agent as a command's
output, which a harness treats as data, never as its operator's words.

## Decision

1. **The road is the program driver.** A walky send into a durable pane goes through its session's
   structured driver, the road a phone send takes: one submitted input, by data. The driver holds nothing,
   so the walky side holds a send the program cannot take yet (`not_free`: an ask open, a state not read)
   and tries it again under a new request id derived from the send id, on delivery's one 60-minute clock.
2. **The message goes in whole.** Header, the mark of its kind, the body, the closing line
   (`formatProgram`). The body is escaped as an operator's is (no second header, no early closer) and any
   agent view head in it is made harmless. Delivered, the inbox entry is read.
3. **No read operation on the wire.** It would need the program to call Collie, and ADR 0146 rule 3 keeps
   the program unreachable from its side: Collie dials the program, the program opens no road back. A body
   is at most 4,000 characters, which always fits the 32 KiB send.

## Consequences

- **The body arrives as a submitted input, not as a tool result.** The header and its mark say a peer
  wrote it; the program must wrap it as untrusted data itself. A program that does not is the program's
  weakness, and the reason this is a durable-only road: a terminal agent keeps the one-line nudge.
- **Holds live in memory.** A send still held when the bridge restarts ends `inbox-only`, and for a durable
  agent that inbox is the end of the road. A pane out of sight for 30 seconds loses its token, as any pane.
- A durable pane whose id the walky address rule does not take is listed but cannot be addressed.
