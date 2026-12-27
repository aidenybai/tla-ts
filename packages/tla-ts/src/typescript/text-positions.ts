export const findMatchPositions = (text: string, pattern: RegExp): number[] => {
  pattern.lastIndex = 0;
  const positions: number[] = [];
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    positions.push(match.index);
  }
  return positions;
};

export const hasPositionInRange = (
  positions: readonly number[],
  start: number,
  end: number,
): boolean => {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (positions[mid] < start) low = mid + 1;
    else high = mid;
  }
  return low < positions.length && positions[low] < end;
};
