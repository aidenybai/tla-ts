import { v1 } from "uuid";

const OPTIONS = {
  clockseq: 1,
  node: Uint8Array.of(1, 2, 3, 4, 5, 6),
  nsecs: 0,
  random: new Uint8Array(16),
};
const FIRST = Date.UTC(2024, 0, 1);

let previous = "";
let latest = v1({ ...OPTIONS, msecs: FIRST });

export const createNext = () => {
  previous = v1({ ...OPTIONS, msecs: FIRST });
  latest = v1({ ...OPTIONS, msecs: FIRST + 10 * 60 * 1000 });
};

export const isSortedByTime = () => previous < latest;
