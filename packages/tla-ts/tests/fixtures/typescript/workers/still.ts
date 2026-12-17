// A module whose search finds one state, so no state ever waits for a worker.
let reads = 0;

export const read = () => reads;
