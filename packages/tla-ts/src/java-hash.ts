export const getJavaHashCode = (text: string): number => {
  let hash = 0;
  for (let index = 0; index < text.length; index++) {
    hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0;
  }
  return hash;
};

export const getLongHash = (value: bigint) =>
  Number(BigInt.asIntN(32, value ^ (BigInt.asUintN(64, value) >> 32n)));

export const getHashMapCapacity = (size: number) => {
  let capacity = 16;
  while (size > capacity * 0.75) capacity *= 2;
  return capacity;
};

export const getHashMapBucket = (hash: number, capacity: number) =>
  (hash ^ (hash >>> 16)) & (capacity - 1);

export const getHashMapOrder = <Key>(keys: Key[], getHashCode: (key: Key) => number) => {
  const unique = [...new Set(keys)];
  const capacity = getHashMapCapacity(unique.length);
  return unique
    .map((key, index) => ({ key, index, bucket: getHashMapBucket(getHashCode(key), capacity) }))
    .sort((left, right) => left.bucket - right.bucket || left.index - right.index)
    .map((entry) => entry.key);
};
