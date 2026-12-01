import { TlaError } from "../../../tla-ts/src/errors";

// The most characters of a program's TLA+ code that the page shows and checks, measured in headless
// Chromium 131, whose renderer gives the page and its worker 4,096 MB of heap each on a machine of
// 123 GB. Of old spaces (--max-old-space-size) of 512, 768, 1,024, 1,536 and 2,048 MB, the smallest
// that the playground showed and checked Effect's programs within, and the largest that ran out of
// memory:
//
//                           characters   ran within   ran out within
//   Deferred.ts             5.7 million     512 MB
//   TxChunk.ts              9.1 million     768 MB         512 MB
//   TxSubscriptionRef.ts   14.5 million   1,024 MB         768 MB
//   RequestResolver.ts     29.7 million   2,048 MB       1,536 MB
//
// About 70 MB a million characters, for a program whose check reaches one state. Each state that a
// check keeps holds a heap of its own: Schema.ts, of 21.7 million, whose search reaches 256 states,
// ran out of the whole 4,096 MB in its check. So the bound leaves two thirds of the heap to a
// check's states: a program at the bound needs about 1,400 MB to be shown and to start its check.
const MOST_CODE_CHARACTERS = 20_000_000;

// Stops at a program whose code, of length characters, passes the most characters that the page
// shows.
export const checkCodeLength = (length: number) => {
  if (length > MOST_CODE_CHARACTERS) {
    throw new TlaError(
      `tla-ts can't check a program whose TLA+ spec has more than ${MOST_CODE_CHARACTERS} characters on the website: this program's has ${length}, which the page could run out of memory to show and check`,
    );
  }
};
