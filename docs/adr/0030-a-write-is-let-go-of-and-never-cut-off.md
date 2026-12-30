# 0030 — A write is let go of, and never cut off

Status: accepted · 2026-12-28 · TASK-165

## Context

A read that waits too long is told of at 12 s and given up at 60 s
(`read-time.ts`). A write had neither. Cut off, it leaves nobody knowing what
became of it, so it was simply waited for: a form with four lost answers in a
row found its words after 47 s, and with a server that took the request and
stayed silent it never did. The person saw a turning button and could not tell
whether to press again or leave.

What a lost answer means is settled already: the write may be saved, its key is
kept, and a repeat is safe (ADR 0007). A write of the queue is kept on the
device when there is no connection (ADR 0012, 0013). Silence needed no rules of
its own, only a moment at which it counts as one of these.

## Decision

- **At 12 s from the press the app says that there is no answer yet**, and to
  neither close the app nor press again. It does not say that nothing is lost: until
  45 s the write is kept nowhere but in the request. It is a passing notice, not an
  error, and one for however many writes. It counts across the repeats of one press,
  and goes with the answer or with the sheet. Once the server has said yes and only the
  lists are being read, it says that instead: the write has its answer (TASK-204).
- **At 45 s of silence nobody waits for the request any more, and it goes on.**
  `answerInTime` ends the wait with `SilentWriteError`, which is a lost answer by
  every existing rule. It aborts nothing.
  - A write of the queue is `'parked'`, as with no connection: its sheet closes,
    it is stored, and it is sent again under its key. A refusal lands in the
    list of what was not saved. So does a fourth silence, and there the card says
    that the write may be saved already, and to look before it is removed.
  - The writes of the queue behind it are `'parked'` with it, and one pressed later
    is at once (`queueStuck`). The one ahead is tried four times, and would hold them
    for as many silences. One that has stood in the queue for 45 s is parked too: the
    silent one may be another tab's. Their order and their keys stay as they were.
  - What a sheet says is waiting to be sent is taken back once the queue moves.
  - Any other write frees its button and says that it may be saved and that a
    repeat is safe. It is not repeated by itself: three more silences would be
    three minutes.
- **The late answer is heard.** How a write ended after its form was let go of,
  or left, is told by the app wherever the person is, and everything is read
  again. It names the kind of the record («Goal», «Expense»), never its name or an
  amount. Nothing is told of a try that was sent again since, for that one has the
  outcome, nor to another account.
- **None of the late answers is lost.** They are a list (`late-answers.ts`). Behind
  the lock they wait for it to open, and several are told in one notice: of a pile of
  toasts only the top one is read, and a refusal may lie under it. One record that
  several older tries were written over is named once.
- **The words fit whoever reads them.** To somebody with no form in front of them the
  app says what to check or enter anew, and never to try again. An error of the server
  is not blamed on the data. A deletion is told as a deletion, also one that is a
  stamp on the row (goals, assets), and the screen of the deleted record closes when
  the answer comes late as well (`useDeletionEnd`).
- **An edit that may lie over a newer one is told of.** A change carries no key and
  the server keeps no version of a record, so of two changes the one that lands last
  stays. When an older one is answered after a newer one was sent, and they set the
  same field to different values, the app reads everything again and asks to check
  what is saved. It is told of writes of the queue too. The answer does not say which
  landed last, so the words are that it may have.
- **Only the time somebody looks at the page counts.** Out of sight or asleep,
  neither limit comes nearer.
- **One place for each half.** The waiting is in `useWriteHold`, `useDraft` and
  `useDeletion`, which every form, sheet and the month close already go through.
  The words are in `useWriteWords`, in the shell of the account.

## Why 45 seconds

- Safari on a phone is reported to drop a silent request after about 60 s, as if
  the connection were gone. Then the app would send it again and start waiting
  anew, so ours has to come first. Playwright's WebKit did not drop one within
  100 s, so this is not measured here.
- An ordinary write takes well under a second, and a cold start of the API a few.
  An answer that needs more than 45 s is not coming.
- The words come at 12 s, so the rest of the wait is not a silent one.

The longest wait there can be is a mix: three lost answers and then silence. With
ten seconds to lose each of the three, that is 37 s and 45 s more. A write behind
another one is not held longer than that one, nor for more than 45 s in the queue.

## Considered options

- Aborting at the limit: the server goes on with the write, and its answer, which
  is the only thing that says what happened, is thrown away.
- Repeating at 12 s under the same key: the repeat waits in the database for the
  first try, so it is no faster, and it holds one more connection of a server
  that is already in trouble.
- A version on every record, so that the server refuses an older edit: the only way
  to prevent the overwriting and not only to tell of it. It needs a migration and a
  change of each contract, so it is a task of its own (TASK-172).
- Closing the form at 12 s and going on behind it: for a write that is not in the
  queue there is nowhere to keep what was typed if it is refused.

## Consequences

- A write that is not in the queue does not survive the app being closed before
  its answer. It never did: only the queue is stored.
- A write of the queue is stored from the moment it is parked. An app closed in
  the first 45 s relies on the request that is already on its way.
- Since ADR 0031 an older edit is refused by the server, and what follows is about edits
  without a version alone: those of an older app, or over a record from its cache.
- An older edit that lands over a newer one is told of only by the tab that sent it,
  while it is open. Closed, reloaded, or with the connection to the older request
  broken, it hears nothing, and neither does another tab or device.
- The notice may come for nothing: when the older edit was in time and only its answer
  was late, the newer one stands. Then the person finds what they expect.
- Switches that write at once, in Settings and on an account, are let go of at
  45 s as well, and do not have the words of the twelfth second.
