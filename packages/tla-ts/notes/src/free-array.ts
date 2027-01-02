// Bun frees a dropped array only at its next collection, which a search that allocates little may not reach for gigabytes.
export const freeArray = (array: ArrayBufferView) => {
  if (array.buffer instanceof ArrayBuffer) array.buffer.transfer(0);
};
