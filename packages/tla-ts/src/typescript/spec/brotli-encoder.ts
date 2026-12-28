// Node's binding to brotli and the C code of its encoder at qualities 4, 10 and 11, as JavaScript.
export const BROTLI_ENCODER = String.raw`const NO_PARAMETER = 0xffffffff;
const OPERATION_PROCESS = 0, OPERATION_FLUSH = 1, OPERATION_FINISH = 2, OPERATION_METADATA = 3;
const STREAM_PROCESSING = 0, STREAM_FLUSH_REQUESTED = 1, STREAM_FINISHED = 2, STREAM_METADATA_HEAD = 3, STREAM_METADATA_BODY = 4;
const MODE_FONT = 2, NO_METADATA = 0xffffffff;
const CONTEXT_UTF8 = 2, CONTEXT_SIGNED = 3, LITERAL_CONTEXT_BITS = 6, DISTANCE_CONTEXT_BITS = 2;
const LITERAL_SYMBOLS = 256, COMMAND_SYMBOLS = 704, DISTANCE_SYMBOLS = 544, SHORT_DISTANCE_CODES = 16, BLOCK_LENGTH_SYMBOLS = 26, MAX_BLOCK_TYPES = 256;
const LENGTH_CODES = 18, REPEAT_PREVIOUS_LENGTH = 16, REPEAT_ZERO_LENGTH = 17, WINDOW_GAP = 16;
const NO_COST = 1.7e38, NO_INDEX = 0xffffffff, HUGE_COST = 1e99;
const LENGTH_CODE_ORDER = [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const PREFIX_CODE_OFFSET = [1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113, 145, 177, 209, 241, 305, 369, 497, 753, 1265, 2289, 4337, 8433, 16625];
const PREFIX_CODE_BITS = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24];
const INSERT_BASE = [0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 18, 26, 34, 50, 66, 98, 130, 194, 322, 578, 1090, 2114, 6210, 22594];
const INSERT_EXTRA = [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24];
const COPY_BASE = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 18, 22, 30, 38, 54, 70, 102, 134, 198, 326, 582, 1094, 2118];
const COPY_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24];
const LOG2 = [0];
for (let value = 1; value < 256; value++) LOG2[value] = MathFround(MathLog2(value));

const getLog2 = (value) => (value < 256 ? LOG2[value] : MathLog2(value));
const getLog2Floor = (value) => 31 - MathClz32(value);
const getSmaller = (first, second) => (first < second ? first : second);
const getLarger = (first, second) => (first > second ? first : second);
const getMatchLength = (first, firstStart, second, secondStart, limit) => {
  let length = 0;
  while (length < limit && first[firstStart + length] === second[secondStart + length]) length++;
  return length;
};
const hash32 = (data, start, bits) => MathImul(data[start] | (data[start + 1] << 8) | (data[start + 2] << 16) | (data[start + 3] << 24), 0x1e35a7bd) >>> (32 - bits);

const getInsertCode = (length) => {
  if (length < 6) return length;
  if (length < 130) {
    const bits = getLog2Floor(length - 2) - 1;
    return (bits << 1) + ((length - 2) >> bits) + 2;
  }
  if (length < 2114) return getLog2Floor(length - 66) + 10;
  return length < 6210 ? 21 : length < 22594 ? 22 : 23;
};
const getCopyCode = (length) => {
  if (length < 10) return length - 2;
  if (length < 134) {
    const bits = getLog2Floor(length - 6) - 1;
    return (bits << 1) + ((length - 6) >> bits) + 4;
  }
  return length < 2118 ? getLog2Floor(length - 70) + 12 : 23;
};
const combineLengthCodes = (insertCode, copyCode, usesLastDistance) => {
  const low = (copyCode & 7) | ((insertCode & 7) << 3);
  if (usesLastDistance && insertCode < 8 && copyCode < 16) return copyCode < 8 ? low : low | 64;
  const offset = 2 * ((copyCode >> 3) + 3 * (insertCode >> 3));
  return ((offset << 5) + 0x40 + ((0x520d40 >> offset) & 0xc0)) | low;
};
const getDistanceBucket = (distanceCode, distance) => (1 << (distance.postfixBits + 2)) + (distanceCode - SHORT_DISTANCE_CODES - distance.directCodes);
const getDistancePrefix = (distanceCode, distance) => {
  if (distanceCode < SHORT_DISTANCE_CODES + distance.directCodes) return distanceCode;
  const value = getDistanceBucket(distanceCode, distance);
  const bucket = getLog2Floor(value) - 1;
  const bits = bucket - distance.postfixBits;
  return (bits << 10) | (SHORT_DISTANCE_CODES + distance.directCodes + ((2 * (bits - 1) + ((value >> bucket) & 1)) << distance.postfixBits) + (value & ((1 << distance.postfixBits) - 1)));
};
const getDistanceExtra = (distanceCode, distance) => {
  if (distanceCode < SHORT_DISTANCE_CODES + distance.directCodes) return 0;
  const value = getDistanceBucket(distanceCode, distance);
  const bucket = getLog2Floor(value) - 1;
  return (value - ((2 + ((value >> bucket) & 1)) << bucket)) >> distance.postfixBits;
};
const createCommand = (distance, insertLength, copyLength, lengthDelta, distanceCode) => {
  const distancePrefix = getDistancePrefix(distanceCode, distance);
  return {
    insertLength,
    copyLength: (copyLength | (lengthDelta << 25)) >>> 0,
    distanceExtra: getDistanceExtra(distanceCode, distance),
    prefix: combineLengthCodes(getInsertCode(insertLength), getCopyCode(copyLength + lengthDelta), (distancePrefix & 0x3ff) === 0),
    distancePrefix,
  };
};
const createInsertCommand = (insertLength) => ({
  insertLength,
  copyLength: 4 << 25,
  distanceExtra: 0,
  prefix: combineLengthCodes(getInsertCode(insertLength), getCopyCode(4), false),
  distancePrefix: SHORT_DISTANCE_CODES,
});
const restoreDistanceCode = (command, distance) => {
  const code = command.distancePrefix & 0x3ff, first = SHORT_DISTANCE_CODES + distance.directCodes;
  if (code < first) return code;
  const bits = command.distancePrefix >> 10;
  const offset = ((2 + (((code - first) >> distance.postfixBits) & 1)) << bits) - 4;
  return ((offset + command.distanceExtra) << distance.postfixBits) + ((code - first) & ((1 << distance.postfixBits) - 1)) + first;
};
const getDistanceContext = (command) => {
  const high = command.prefix >> 6, low = command.prefix & 7;
  return (high === 0 || high === 2 || high === 4 || high === 7) && low <= 2 ? low : 3;
};
const getCopyLength = (command) => command.copyLength & 0x1ffffff;
const getCopyLengthCode = (command) => (command.copyLength & 0x1ffffff) + ((command.copyLength & ~0x1ffffff) >> 25);

const getDistanceLimit = (distance, postfixBits, directCodes) => {
  if (distance <= directCodes) return { alphabet: distance + SHORT_DISTANCE_CODES, distance };
  const offset = ((distance - directCodes) >> postfixBits) + 4;
  const bits = getLog2Floor(offset) - 1;
  const group = ((bits - 1) << 1) | ((offset >> bits) & 1);
  if (group === 0) return { alphabet: directCodes + SHORT_DISTANCE_CODES, distance: directCodes };
  const last = group - 1, postfix = (1 << postfixBits) - 1, lastBits = (last >> 1) + 1;
  const start = 2 ** (lastBits + 1) - 4 + (last & 1) * 2 ** lastBits;
  return {
    alphabet: ((last << postfixBits) | postfix) + directCodes + SHORT_DISTANCE_CODES + 1,
    distance: (start + 2 ** lastBits - 1) * 2 ** postfixBits + postfix + directCodes + 1,
  };
};
const createDistanceParams = (postfixBits, directCodes, isLargeWindow) => {
  if (isLargeWindow) {
    const limit = getDistanceLimit(0x7ffffffc, postfixBits, directCodes);
    return { postfixBits, directCodes, alphabetSize: SHORT_DISTANCE_CODES + directCodes + (62 << (postfixBits + 1)), usedAlphabetSize: limit.alphabet, maxDistance: limit.distance };
  }
  const alphabetSize = SHORT_DISTANCE_CODES + directCodes + (24 << (postfixBits + 1));
  return { postfixBits, directCodes, alphabetSize, usedAlphabetSize: alphabetSize, maxDistance: directCodes + 2 ** (26 + postfixBits) - 2 ** (postfixBits + 2) };
};

const createHistogram = (size) => ({ counts: new Uint32Array(size), total: 0, cost: Infinity });
const createHistograms = (count, size) => {
  const histograms = [];
  for (let index = 0; index < count; index++) histograms[index] = createHistogram(size);
  return histograms;
};
const clearHistogram = (histogram) => {
  TypedArrayPrototypeFill(histogram.counts, 0);
  histogram.total = 0;
  histogram.cost = Infinity;
};
const copyHistogram = (target, source) => {
  TypedArrayPrototypeSet(target.counts, source.counts);
  target.total = source.total;
  target.cost = source.cost;
};
const cloneHistogram = (histogram) => ({ counts: TypedArrayPrototypeSlice(histogram.counts), total: histogram.total, cost: histogram.cost });
const addSymbol = (histogram, symbol) => {
  histogram.counts[symbol]++;
  histogram.total++;
};
const addHistogram = (target, source) => {
  const counts = target.counts, added = source.counts, size = TypedArrayPrototypeGetLength(counts);
  target.total += source.total;
  for (let index = 0; index < size; index++) if (added[index] !== 0) counts[index] += added[index];
};
const getBitsEntropy = (population, size) => {
  let sum = 0, entropy = 0;
  for (let index = 0; index < size; index++) {
    const count = population[index];
    if (count === 0) continue;
    sum += count;
    entropy -= count * getLog2(count);
  }
  if (sum !== 0) entropy += sum * getLog2(sum);
  return entropy < sum ? sum : entropy;
};
const getPopulationCost = (histogram) => {
  if (histogram.total === 0) return 12;
  const counts = histogram.counts, size = TypedArrayPrototypeGetLength(counts), used = [];
  for (let index = 0; index < size && used.length <= 4; index++) if (counts[index] > 0) used[used.length] = counts[index];
  if (used.length === 1) return 12;
  if (used.length === 2) return 20 + histogram.total;
  if (used.length === 3) return 28 + 2 * (used[0] + used[1] + used[2]) - getLarger(used[0], getLarger(used[1], used[2]));
  if (used.length === 4) {
    for (let first = 0; first < 4; first++) {
      for (let second = first + 1; second < 4; second++) {
        if (used[second] > used[first]) {
          const larger = used[second];
          used[second] = used[first];
          used[first] = larger;
        }
      }
    }
    const smallest = used[2] + used[3];
    return 37 + 3 * smallest + 2 * (used[0] + used[1]) - getLarger(smallest, used[0]);
  }
  const depths = new Uint32Array(LENGTH_CODES), logTotal = getLog2(histogram.total);
  let bits = 0, maxDepth = 1;
  for (let index = 0; index < size; ) {
    if (counts[index] > 0) {
      const symbolBits = logTotal - getLog2(counts[index]);
      const depth = getSmaller(MathFloor(symbolBits + 0.5), 15);
      bits += counts[index] * symbolBits;
      if (depth > maxDepth) maxDepth = depth;
      depths[depth]++;
      index++;
      continue;
    }
    const start = index;
    while (index < size && counts[index] === 0) index++;
    if (index === size) break;
    let zeros = index - start;
    if (zeros < 3) depths[0] += zeros;
    else {
      for (zeros -= 2; zeros > 0; zeros >>= 3) {
        depths[REPEAT_ZERO_LENGTH]++;
        bits += 3;
      }
    }
  }
  bits += 18 + 2 * maxDepth;
  return bits + getBitsEntropy(depths, LENGTH_CODES);
};

const isPairLess = (first, second) => (first.diff !== second.diff ? first.diff > second.diff : first.second - first.first > second.second - second.first);
const getClusterCostDiff = (first, second) => first * getLog2(first) + second * getLog2(second) - (first + second) * getLog2(first + second);
const pushPair = (histograms, scratch, clusterSizes, one, other, maxPairs, queue) => {
  if (one === other) return;
  const first = getSmaller(one, other), second = getLarger(one, other);
  const pairs = queue.pairs;
  let diff = 0.5 * getClusterCostDiff(clusterSizes[first], clusterSizes[second]), combo = 0;
  diff -= histograms[first].cost;
  diff -= histograms[second].cost;
  if (histograms[first].total === 0) combo = histograms[second].cost;
  else if (histograms[second].total === 0) combo = histograms[first].cost;
  else {
    const threshold = queue.count === 0 ? HUGE_COST : getLarger(0, pairs[0].diff);
    copyHistogram(scratch, histograms[first]);
    addHistogram(scratch, histograms[second]);
    combo = getPopulationCost(scratch);
    if (combo >= threshold - diff) return;
  }
  const pair = { first, second, combo, diff: diff + combo };
  if (queue.count > 0 && isPairLess(pairs[0], pair)) {
    if (queue.count < maxPairs) pairs[queue.count++] = pairs[0];
    pairs[0] = pair;
  } else if (queue.count < maxPairs) pairs[queue.count++] = pair;
};
const combineHistograms = (histograms, scratch, clusterSizes, symbols, symbolStart, clusters, clusterStart, initialCount, symbolCount, maxClusters, maxPairs) => {
  const queue = { pairs: [], count: 0 }, pairs = queue.pairs;
  let count = initialCount, threshold = 0, minClusters = 1;
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) pushPair(histograms, scratch, clusterSizes, clusters[clusterStart + first], clusters[clusterStart + second], maxPairs, queue);
  }
  while (count > minClusters) {
    if (pairs[0].diff >= threshold) {
      threshold = HUGE_COST;
      minClusters = maxClusters;
      continue;
    }
    const first = pairs[0].first, second = pairs[0].second;
    addHistogram(histograms[first], histograms[second]);
    histograms[first].cost = pairs[0].combo;
    clusterSizes[first] += clusterSizes[second];
    for (let index = symbolStart; index < symbolStart + symbolCount; index++) if (symbols[index] === second) symbols[index] = first;
    for (let index = 0; index < count; index++) {
      if (clusters[clusterStart + index] === second) {
        for (let next = index; next < count - 1; next++) clusters[clusterStart + next] = clusters[clusterStart + next + 1];
        break;
      }
    }
    count--;
    let kept = 0;
    for (let index = 0; index < queue.count; index++) {
      const pair = pairs[index];
      if (pair.first === first || pair.second === first || pair.first === second || pair.second === second) continue;
      if (isPairLess(pairs[0], pair)) {
        const front = pairs[0];
        pairs[0] = pair;
        pairs[kept] = front;
      } else pairs[kept] = pair;
      kept++;
    }
    queue.count = kept;
    for (let index = 0; index < count; index++) pushPair(histograms, scratch, clusterSizes, first, clusters[clusterStart + index], maxPairs, queue);
  }
  return count;
};
const getBitCostDistance = (histogram, candidate, scratch) => {
  if (histogram.total === 0) return 0;
  copyHistogram(scratch, histogram);
  addHistogram(scratch, candidate);
  return getPopulationCost(scratch) - candidate.cost;
};
const findClosestCluster = (histogram, histograms, clusters, count, start, scratch) => {
  let closest = start, fewest = getBitCostDistance(histogram, histograms[start], scratch);
  for (let index = 0; index < count; index++) {
    const bits = getBitCostDistance(histogram, histograms[clusters[index]], scratch);
    if (bits < fewest) {
      fewest = bits;
      closest = clusters[index];
    }
  }
  return closest;
};
const remapHistograms = (input, clusters, count, output, scratch, symbols) => {
  for (let index = 0; index < input.length; index++) symbols[index] = findClosestCluster(input[index], output, clusters, count, index === 0 ? symbols[0] : symbols[index - 1], scratch);
  for (let index = 0; index < count; index++) clearHistogram(output[clusters[index]]);
  for (let index = 0; index < input.length; index++) addHistogram(output[symbols[index]], input[index]);
};
const reindexHistograms = (histograms, symbols) => {
  const indexes = [], reindexed = [];
  for (let index = 0; index < symbols.length; index++) {
    const symbol = symbols[index];
    if (indexes[symbol] === undefined) {
      indexes[symbol] = reindexed.length;
      reindexed[reindexed.length] = histograms[symbol];
    }
    symbols[index] = indexes[symbol];
  }
  return reindexed;
};
const clusterHistograms = (input, maxHistograms) => {
  const clusterSizes = [], clusters = [], output = [], symbols = [];
  const scratch = createHistogram(TypedArrayPrototypeGetLength(input[0].counts));
  let count = 0;
  for (let index = 0; index < input.length; index++) {
    clusterSizes[index] = 1;
    clusters[index] = 0;
    output[index] = cloneHistogram(input[index]);
    output[index].cost = getPopulationCost(input[index]);
    symbols[index] = index;
  }
  for (let start = 0; start < input.length; start += 64) {
    const combined = getSmaller(input.length - start, 64);
    for (let index = 0; index < combined; index++) clusters[count + index] = start + index;
    count += combineHistograms(output, scratch, clusterSizes, symbols, start, clusters, count, combined, combined, maxHistograms, 2048);
  }
  count = combineHistograms(output, scratch, clusterSizes, symbols, 0, clusters, 0, count, input.length, maxHistograms, getSmaller(64 * count, (count >> 1) * count));
  remapHistograms(input, clusters, count, output, scratch, symbols);
  return { contextMap: symbols, histograms: reindexHistograms(output, symbols) };
};

const createBlockSplit = () => ({ typeCount: 0, blockCount: 0, types: [], lengths: [] });
const addVector = (histogram, data, start, count) => {
  histogram.total += count;
  for (let index = start; index < start + count; index++) histogram.counts[data[index]]++;
};
const getNextRandom = (seed) => MathImul(seed, 16807) >>> 0;
const fillInitialHistograms = (data, length, stride, histograms, count) => {
  const blockLength = MathFloor(length / count);
  let seed = 7;
  for (let index = 0; index < count; index++) {
    clearHistogram(histograms[index]);
    let position = MathFloor((length * index) / count);
    if (index !== 0) {
      seed = getNextRandom(seed);
      position += seed % blockLength;
    }
    if (position + stride >= length) position = length - stride - 1;
    addVector(histograms[index], data, position, stride);
  }
};
const refineHistograms = (data, length, stride, histograms, count, scratch) => {
  const rounds = MathFloor((MathFloor((2 * length) / stride) + 100 + count - 1) / count) * count;
  let seed = 7;
  for (let round = 0; round < rounds; round++) {
    clearHistogram(scratch);
    if (stride >= length) addVector(scratch, data, 0, length);
    else {
      seed = getNextRandom(seed);
      addVector(scratch, data, seed % (length - stride + 1), stride);
    }
    addHistogram(histograms[round % count], scratch);
  }
};
const findBlocks = (data, length, switchCost, histograms, count, size, insertCost, cost, switchSignal, blockIds) => {
  if (count <= 1) {
    TypedArrayPrototypeFill(blockIds, 0);
    return 1;
  }
  const bitmapLength = (count + 7) >> 3;
  for (let index = 0; index < count; index++) insertCost[index] = getLog2(histograms[index].total);
  for (let symbol = size - 1; symbol >= 0; symbol--) {
    for (let index = 0; index < count; index++) {
      const uses = histograms[index].counts[symbol];
      insertCost[symbol * count + index] = insertCost[index] - (uses === 0 ? -2 : getLog2(uses));
    }
  }
  TypedArrayPrototypeFill(cost, 0);
  TypedArrayPrototypeFill(switchSignal, 0);
  for (let position = 0; position < length; position++) {
    const signalStart = position * bitmapLength, costStart = data[position] * count;
    let lowest = HUGE_COST;
    for (let index = 0; index < count; index++) {
      cost[index] += insertCost[costStart + index];
      if (cost[index] < lowest) {
        lowest = cost[index];
        blockIds[position] = index;
      }
    }
    const highest = position < 2000 ? switchCost * (0.77 + (0.07 / 2000) * position) : switchCost;
    for (let index = 0; index < count; index++) {
      cost[index] -= lowest;
      if (cost[index] >= highest) {
        cost[index] = highest;
        switchSignal[signalStart + (index >> 3)] |= 1 << (index & 7);
      }
    }
  }
  let blockCount = 1, current = blockIds[length - 1];
  for (let position = length - 2; position >= 0; position--) {
    if ((switchSignal[position * bitmapLength + (current >> 3)] & (1 << (current & 7))) !== 0 && current !== blockIds[position]) {
      current = blockIds[position];
      blockCount++;
    }
    blockIds[position] = current;
  }
  return blockCount;
};
const remapBlockIds = (blockIds, length) => {
  const newIds = [];
  let count = 0;
  for (let index = 0; index < length; index++) {
    const blockId = blockIds[index];
    if (newIds[blockId] === undefined) newIds[blockId] = count++;
    blockIds[index] = newIds[blockId];
  }
  return count;
};
const buildBlockHistograms = (data, length, blockIds, histograms, count) => {
  for (let index = 0; index < count; index++) clearHistogram(histograms[index]);
  for (let index = 0; index < length; index++) addSymbol(histograms[blockIds[index]], data[index]);
};
const clusterBlocks = (data, length, blockCount, blockIds, size, split) => {
  const symbols = [], blockLengths = [], allHistograms = [], clusterSizes = [];
  const batch = createHistograms(getSmaller(blockCount, 64), size), histogram = createHistogram(size), scratch = createHistogram(size);
  for (let index = 0, block = 0, blockStart = 0; index < length; index++) {
    if (index + 1 === length || blockIds[index] !== blockIds[index + 1]) {
      blockLengths[block++] = index + 1 - blockStart;
      blockStart = index + 1;
    }
  }
  let position = 0;
  for (let start = 0; start < blockCount; start += 64) {
    const combined = getSmaller(blockCount - start, 64);
    const sizes = [], clusters = [], batchSymbols = [], remap = [];
    for (let index = 0; index < combined; index++) {
      clearHistogram(batch[index]);
      addVector(batch[index], data, position, blockLengths[start + index]);
      position += blockLengths[start + index];
      batch[index].cost = getPopulationCost(batch[index]);
      clusters[index] = batchSymbols[index] = index;
      sizes[index] = 1;
    }
    const count = combineHistograms(batch, scratch, sizes, batchSymbols, 0, clusters, 0, combined, combined, 64, 2048);
    const first = allHistograms.length;
    for (let index = 0; index < count; index++) {
      allHistograms[first + index] = cloneHistogram(batch[clusters[index]]);
      clusterSizes[first + index] = sizes[clusters[index]];
      remap[clusters[index]] = index;
    }
    for (let index = 0; index < combined; index++) symbols[start + index] = first + remap[batchSymbols[index]];
  }
  const clusterCount = allHistograms.length, clusters = [];
  for (let index = 0; index < clusterCount; index++) clusters[index] = index;
  const count = combineHistograms(allHistograms, scratch, clusterSizes, symbols, 0, clusters, 0, clusterCount, blockCount, MAX_BLOCK_TYPES, getSmaller(64 * clusterCount, (clusterCount >> 1) * clusterCount));
  const newIndexes = [];
  let nextIndex = 0;
  position = 0;
  for (let block = 0; block < blockCount; block++) {
    clearHistogram(histogram);
    addVector(histogram, data, position, blockLengths[block]);
    position += blockLengths[block];
    const closest = findClosestCluster(histogram, allHistograms, clusters, count, block === 0 ? symbols[0] : symbols[block - 1], scratch);
    symbols[block] = closest;
    if (newIndexes[closest] === undefined) newIndexes[closest] = nextIndex++;
  }
  let currentLength = 0, mergedCount = 0, maxType = 0;
  for (let block = 0; block < blockCount; block++) {
    currentLength += blockLengths[block];
    if (block + 1 === blockCount || symbols[block] !== symbols[block + 1]) {
      const type = newIndexes[symbols[block]];
      split.types[mergedCount] = type;
      split.lengths[mergedCount++] = currentLength;
      if (type > maxType) maxType = type;
      currentLength = 0;
    }
  }
  split.blockCount = mergedCount;
  split.typeCount = maxType + 1;
};
const splitVector = (data, length, size, symbolsPerHistogram, maxHistograms, stride, switchCost, quality) => {
  const split = createBlockSplit();
  if (length === 0) {
    split.typeCount = 1;
    return split;
  }
  if (length < 128) {
    split.typeCount = split.blockCount = 1;
    split.types[0] = 0;
    split.lengths[0] = length;
    return split;
  }
  const initialCount = getSmaller(MathFloor(length / symbolsPerHistogram) + 1, maxHistograms);
  const histograms = createHistograms(initialCount, size);
  fillInitialHistograms(data, length, stride, histograms, initialCount);
  refineHistograms(data, length, stride, histograms, initialCount, createHistogram(size));
  const blockIds = new Uint8Array(length), insertCost = new Float64Array(size * initialCount), cost = new Float64Array(initialCount), switchSignal = new Uint8Array(length * ((initialCount + 7) >> 3));
  const rounds = quality < 11 ? 3 : 10;
  let count = initialCount, blockCount = 0;
  for (let round = 0; round < rounds; round++) {
    blockCount = findBlocks(data, length, switchCost, histograms, count, size, insertCost, cost, switchSignal, blockIds);
    count = remapBlockIds(blockIds, length);
    buildBlockHistograms(data, length, blockIds, histograms, count);
  }
  clusterBlocks(data, length, blockCount, blockIds, size, split);
  return split;
};
const countLiterals = (commands, count) => {
  let total = 0;
  for (let index = 0; index < count; index++) total += commands[index].insertLength;
  return total;
};
const splitBlocks = (commands, commandCount, data, start, mask, quality, metaBlock) => {
  const literalCount = countLiterals(commands, commandCount), literals = new Uint8Array(literalCount);
  const prefixes = new Uint16Array(commandCount), distances = new Uint16Array(commandCount);
  let position = start, literal = 0, distanceCount = 0;
  for (let index = 0; index < commandCount; index++) {
    const command = commands[index];
    for (let left = command.insertLength; left > 0; left--) literals[literal++] = data[position++ & mask];
    position += getCopyLength(command);
    prefixes[index] = command.prefix;
    if (getCopyLength(command) !== 0 && command.prefix >= 128) distances[distanceCount++] = command.distancePrefix & 0x3ff;
  }
  metaBlock.literalSplit = splitVector(literals, literalCount, LITERAL_SYMBOLS, 544, 100, 70, 28.1, quality);
  metaBlock.commandSplit = splitVector(prefixes, commandCount, COMMAND_SYMBOLS, 530, 50, 40, 13.5, quality);
  metaBlock.distanceSplit = splitVector(distances, distanceCount, DISTANCE_SYMBOLS, 544, 50, 40, 14.6, quality);
};

const createSplitIterator = (split) => ({ split, index: 0, type: 0, left: split.blockCount === 0 ? 0 : split.lengths[0] });
const advanceSplit = (iterator) => {
  if (iterator.left === 0) {
    iterator.index++;
    iterator.type = iterator.split.types[iterator.index];
    iterator.left = iterator.split.lengths[iterator.index];
  }
  iterator.left--;
};
const buildContextHistograms = (commands, commandCount, metaBlock, data, start, mask, initialByte, initialByte2, contextMode, literalHistograms, commandHistograms, distanceHistograms) => {
  const literalSplit = createSplitIterator(metaBlock.literalSplit), commandSplit = createSplitIterator(metaBlock.commandSplit), distanceSplit = createSplitIterator(metaBlock.distanceSplit);
  let position = start, previousByte = initialByte, previousByte2 = initialByte2;
  for (let index = 0; index < commandCount; index++) {
    const command = commands[index];
    advanceSplit(commandSplit);
    addSymbol(commandHistograms[commandSplit.type], command.prefix);
    for (let left = command.insertLength; left !== 0; left--) {
      const literal = data[position++ & mask];
      advanceSplit(literalSplit);
      addSymbol(literalHistograms[contextMode === undefined ? literalSplit.type : (literalSplit.type << LITERAL_CONTEXT_BITS) + getContext(contextMode, previousByte, previousByte2)], literal);
      previousByte2 = previousByte;
      previousByte = literal;
    }
    const copyLength = getCopyLength(command);
    if (copyLength === 0) continue;
    position += copyLength;
    previousByte2 = data[(position - 2) & mask];
    previousByte = data[(position - 1) & mask];
    if (command.prefix >= 128) {
      advanceSplit(distanceSplit);
      addSymbol(distanceHistograms[(distanceSplit.type << DISTANCE_CONTEXT_BITS) + getDistanceContext(command)], command.distancePrefix & 0x3ff);
    }
  }
};
const hasSameCodes = (first, second) => first.postfixBits === second.postfixBits && first.directCodes === second.directCodes;
const recomputeDistancePrefixes = (commands, count, previous, distance) => {
  if (hasSameCodes(previous, distance)) return;
  for (let index = 0; index < count; index++) {
    const command = commands[index];
    if (getCopyLength(command) === 0 || command.prefix < 128) continue;
    const code = restoreDistanceCode(command, previous);
    command.distancePrefix = getDistancePrefix(code, distance);
    command.distanceExtra = getDistanceExtra(code, distance);
  }
};
const getDistanceCost = (commands, count, previous, distance, scratch) => {
  const isSame = hasSameCodes(previous, distance);
  let extraBits = 0;
  clearHistogram(scratch);
  for (let index = 0; index < count; index++) {
    const command = commands[index];
    if (getCopyLength(command) === 0 || command.prefix < 128) continue;
    let prefix = command.distancePrefix;
    if (!isSame) {
      const code = restoreDistanceCode(command, previous);
      if (code > distance.maxDistance) return undefined;
      prefix = getDistancePrefix(code, distance);
    }
    addSymbol(scratch, prefix & 0x3ff);
    extraBits += prefix >> 10;
  }
  return getPopulationCost(scratch) + extraBits;
};
const chooseDistanceParams = (commands, count, params) => {
  const scratch = createHistogram(DISTANCE_SYMBOLS), previous = params.distance;
  let chosen = previous, lowest = HUGE_COST, isPreviousTried = false, directGroups = 0;
  for (let postfixBits = 0; postfixBits <= 3; postfixBits++) {
    for (; directGroups < 16; directGroups++) {
      const distance = createDistanceParams(postfixBits, directGroups << postfixBits, params.isLargeWindow);
      if (hasSameCodes(distance, previous)) isPreviousTried = true;
      const cost = getDistanceCost(commands, count, previous, distance, scratch);
      if (cost === undefined || cost > lowest) break;
      lowest = cost;
      chosen = distance;
    }
    if (directGroups > 0) directGroups--;
    directGroups >>= 1;
  }
  return !isPreviousTried && getDistanceCost(commands, count, previous, previous, scratch) < lowest ? previous : chosen;
};
const buildMetaBlock = (data, start, mask, params, previousByte, previousByte2, commands, commandCount, contextMode) => {
  const metaBlock = { distance: chooseDistanceParams(commands, commandCount, params) };
  recomputeDistancePrefixes(commands, commandCount, params.distance, metaBlock.distance);
  splitBlocks(commands, commandCount, data, start, mask, params.quality, metaBlock);
  const literalTypes = metaBlock.literalSplit.typeCount;
  const literalHistograms = createHistograms(params.isLiteralContextDisabled ? literalTypes : literalTypes << LITERAL_CONTEXT_BITS, LITERAL_SYMBOLS);
  const distanceHistograms = createHistograms(metaBlock.distanceSplit.typeCount << DISTANCE_CONTEXT_BITS, DISTANCE_SYMBOLS);
  metaBlock.commandHistograms = createHistograms(metaBlock.commandSplit.typeCount, COMMAND_SYMBOLS);
  buildContextHistograms(commands, commandCount, metaBlock, data, start, mask, previousByte, previousByte2, params.isLiteralContextDisabled ? undefined : contextMode, literalHistograms, metaBlock.commandHistograms, distanceHistograms);
  const literals = clusterHistograms(literalHistograms, MAX_BLOCK_TYPES);
  metaBlock.literalHistograms = literals.histograms;
  metaBlock.literalContextMap = literals.contextMap;
  if (params.isLiteralContextDisabled) {
    metaBlock.literalContextMap = [];
    for (let index = 0; index < literalTypes << LITERAL_CONTEXT_BITS; index++) metaBlock.literalContextMap[index] = literals.contextMap[index >> LITERAL_CONTEXT_BITS];
  }
  const distances = clusterHistograms(distanceHistograms, MAX_BLOCK_TYPES);
  metaBlock.distanceHistograms = distances.histograms;
  metaBlock.distanceContextMap = distances.contextMap;
  return metaBlock;
};

const createBlockSplitter = (size, alphabetSize, minBlockSize, threshold) => ({
  size,
  alphabetSize,
  minBlockSize,
  threshold,
  split: createBlockSplit(),
  histograms: [createHistogram(size)],
  combined: createHistograms(2, size),
  targetBlockSize: minBlockSize,
  blockSize: 0,
  current: 0,
  last: 0,
  secondLast: 0,
  lastEntropy: 0,
  secondLastEntropy: 0,
  mergeCount: 0,
});
const finishBlock = (splitter) => {
  const split = splitter.split, histograms = splitter.histograms, alphabetSize = splitter.alphabetSize;
  const blockSize = getLarger(splitter.blockSize, splitter.minBlockSize);
  const histogram = histograms[splitter.current], entropy = getBitsEntropy(histogram.counts, alphabetSize);
  splitter.blockSize = 0;
  if (split.blockCount === 0) {
    split.lengths[0] = blockSize;
    split.types[0] = 0;
    split.blockCount = split.typeCount = 1;
    splitter.lastEntropy = splitter.secondLastEntropy = entropy;
    histograms[++splitter.current] = createHistogram(splitter.size);
    return;
  }
  const withLast = splitter.combined[0], withSecondLast = splitter.combined[1];
  copyHistogram(withLast, histogram);
  addHistogram(withLast, histograms[splitter.last]);
  const lastCombined = getBitsEntropy(withLast.counts, alphabetSize);
  copyHistogram(withSecondLast, histogram);
  addHistogram(withSecondLast, histograms[splitter.secondLast]);
  const secondLastCombined = getBitsEntropy(withSecondLast.counts, alphabetSize);
  const lastDiff = lastCombined - entropy - splitter.lastEntropy, secondLastDiff = secondLastCombined - entropy - splitter.secondLastEntropy;
  if (split.typeCount < MAX_BLOCK_TYPES && lastDiff > splitter.threshold && secondLastDiff > splitter.threshold) {
    split.lengths[split.blockCount] = blockSize;
    split.types[split.blockCount++] = split.typeCount;
    splitter.secondLast = splitter.last;
    splitter.last = split.typeCount++;
    splitter.secondLastEntropy = splitter.lastEntropy;
    splitter.lastEntropy = entropy;
    histograms[++splitter.current] = createHistogram(splitter.size);
    splitter.mergeCount = 0;
    splitter.targetBlockSize = splitter.minBlockSize;
    return;
  }
  if (secondLastDiff < lastDiff - 20) {
    split.lengths[split.blockCount] = blockSize;
    split.types[split.blockCount] = split.types[split.blockCount - 2];
    split.blockCount++;
    const last = splitter.last;
    splitter.last = splitter.secondLast;
    splitter.secondLast = last;
    copyHistogram(histograms[splitter.last], withSecondLast);
    splitter.secondLastEntropy = splitter.lastEntropy;
    splitter.lastEntropy = secondLastCombined;
    splitter.mergeCount = 0;
    splitter.targetBlockSize = splitter.minBlockSize;
  } else {
    split.lengths[split.blockCount - 1] += blockSize;
    copyHistogram(histograms[splitter.last], withLast);
    splitter.lastEntropy = lastCombined;
    if (split.typeCount === 1) splitter.secondLastEntropy = lastCombined;
    if (++splitter.mergeCount > 1) splitter.targetBlockSize += splitter.minBlockSize;
  }
  clearHistogram(histogram);
};
const addSplitterSymbol = (splitter, symbol) => {
  addSymbol(splitter.histograms[splitter.current], symbol);
  if (++splitter.blockSize === splitter.targetBlockSize) finishBlock(splitter);
};
const getSplitHistograms = (splitter) => {
  finishBlock(splitter);
  splitter.histograms.length = splitter.split.typeCount;
  return splitter.histograms;
};
const buildMetaBlockGreedy = (data, start, mask, params, commands, commandCount) => {
  const literals = createBlockSplitter(LITERAL_SYMBOLS, 256, 512, 400), prefixes = createBlockSplitter(COMMAND_SYMBOLS, COMMAND_SYMBOLS, 1024, 500), distances = createBlockSplitter(DISTANCE_SYMBOLS, 64, 512, 100);
  let position = start;
  for (let index = 0; index < commandCount; index++) {
    const command = commands[index], copyLength = getCopyLength(command);
    addSplitterSymbol(prefixes, command.prefix);
    for (let left = command.insertLength; left !== 0; left--) addSplitterSymbol(literals, data[position++ & mask]);
    position += copyLength;
    if (copyLength !== 0 && command.prefix >= 128) addSplitterSymbol(distances, command.distancePrefix & 0x3ff);
  }
  return {
    distance: params.distance,
    literalHistograms: getSplitHistograms(literals),
    commandHistograms: getSplitHistograms(prefixes),
    distanceHistograms: getSplitHistograms(distances),
    literalSplit: literals.split,
    commandSplit: prefixes.split,
    distanceSplit: distances.split,
    literalContextMap: undefined,
    distanceContextMap: undefined,
  };
};

const writeBits = (writer, count, bits) => {
  const bytes = writer.bytes, start = writer.position >> 3;
  const value = bytes[start] | (bits << (writer.position & 7));
  bytes[start] = value & 255;
  bytes[start + 1] = (value >>> 8) & 255;
  bytes[start + 2] = (value >>> 16) & 255;
  bytes[start + 3] = value >>> 24;
  writer.position += count;
};
const padToByte = (writer) => {
  writer.position = (writer.position + 7) & ~7;
  writer.bytes[writer.position >> 3] = 0;
};
const SHELL_GAPS = [132, 57, 23, 10, 4, 1];
const createHuffmanTree = () => ({ counts: new Uint32Array(2 * COMMAND_SYMBOLS + 2), lefts: new Int32Array(2 * COMMAND_SYMBOLS + 2), rights: new Int32Array(2 * COMMAND_SYMBOLS + 2) });
const setNode = (tree, index, count, left, right) => {
  tree.counts[index] = count;
  tree.lefts[index] = left;
  tree.rights[index] = right;
};
const setDepth = (root, tree, depths, maxDepth) => {
  const stack = [-1];
  let level = 0, node = root;
  while (true) {
    if (tree.lefts[node] >= 0) {
      if (++level > maxDepth) return false;
      stack[level] = tree.rights[node];
      node = tree.lefts[node];
      continue;
    }
    depths[tree.rights[node]] = level;
    while (level >= 0 && stack[level] === -1) level--;
    if (level < 0) return true;
    node = stack[level];
    stack[level] = -1;
  }
};
const isNodeLess = (tree, count, value, other) => (count !== tree.counts[other] ? count < tree.counts[other] : value > tree.rights[other]);
const sortTree = (tree, length) => {
  for (let gapIndex = length < 13 ? 5 : length < 57 ? 2 : 0; gapIndex < 6; gapIndex++) {
    const gap = SHELL_GAPS[gapIndex];
    for (let index = gap; index < length; index++) {
      const count = tree.counts[index], value = tree.rights[index];
      let target = index;
      for (; target >= gap && isNodeLess(tree, count, value, target - gap); target -= gap) {
        tree.counts[target] = tree.counts[target - gap];
        tree.rights[target] = tree.rights[target - gap];
      }
      tree.counts[target] = count;
      tree.rights[target] = value;
    }
  }
};
const createDepths = (counts, length, maxDepth, tree, depths) => {
  for (let countLimit = 1; ; countLimit *= 2) {
    let leaves = 0;
    for (let index = length - 1; index >= 0; index--) if (counts[index] !== 0) setNode(tree, leaves++, getLarger(counts[index], countLimit), -1, index);
    if (leaves === 1) {
      depths[tree.rights[0]] = 1;
      return;
    }
    sortTree(tree, leaves);
    setNode(tree, leaves, 0xffffffff, -1, -1);
    setNode(tree, leaves + 1, 0xffffffff, -1, -1);
    let leaf = 0, inner = leaves + 1;
    for (let left = leaves - 1; left !== 0; left--) {
      const first = tree.counts[leaf] <= tree.counts[inner] ? leaf++ : inner++;
      const second = tree.counts[leaf] <= tree.counts[inner] ? leaf++ : inner++;
      const parent = 2 * leaves - left;
      setNode(tree, parent, tree.counts[first] + tree.counts[second], first, second);
      setNode(tree, parent + 1, 0xffffffff, -1, -1);
    }
    if (setDepth(2 * leaves - 1, tree, depths, maxDepth)) return;
  }
};
const reverseRange = (values, start, end) => {
  for (let first = start, last = end - 1; first < last; first++, last--) {
    const value = values[first];
    values[first] = values[last];
    values[last] = value;
  }
};
const pushLength = (codes, code, extra) => {
  codes.lengths[codes.lengths.length] = code;
  codes.extras[codes.extras.length] = extra;
};
const pushRepeats = (codes, code, value, bits, repeats) => {
  if (repeats < 3) {
    for (let index = 0; index < repeats; index++) pushLength(codes, value, 0);
    return;
  }
  const start = codes.lengths.length;
  for (let left = repeats - 3; ; left--) {
    pushLength(codes, code, left & ((1 << bits) - 1));
    left >>= bits;
    if (left === 0) break;
  }
  reverseRange(codes.lengths, start, codes.lengths.length);
  reverseRange(codes.extras, start, codes.extras.length);
};
const pushValueRepeats = (codes, previous, value, count) => {
  let repeats = count;
  if (previous !== value) {
    pushLength(codes, value, 0);
    repeats--;
  }
  if (repeats === 7) {
    pushLength(codes, value, 0);
    repeats--;
  }
  pushRepeats(codes, REPEAT_PREVIOUS_LENGTH, value, 2, repeats);
};
const pushZeroRepeats = (codes, count) => {
  if (count === 11) pushLength(codes, 0, 0);
  pushRepeats(codes, REPEAT_ZERO_LENGTH, 0, 3, count === 11 ? 10 : count);
};
const getRunLength = (values, start, end) => {
  let index = start + 1;
  while (index < end && values[index] === values[start]) index++;
  return index - start;
};
const getLengthCodes = (depths, length) => {
  const codes = { lengths: [], extras: [] };
  let used = length, isZeroRepeated = false, isValueRepeated = false;
  while (used > 0 && depths[used - 1] === 0) used--;
  if (length > 50) {
    let zeros = 0, zeroRuns = 1, values = 0, valueRuns = 1;
    for (let index = 0; index < used; ) {
      const run = getRunLength(depths, index, used);
      if (run >= 3 && depths[index] === 0) {
        zeros += run;
        zeroRuns++;
      }
      if (run >= 4 && depths[index] !== 0) {
        values += run;
        valueRuns++;
      }
      index += run;
    }
    isValueRepeated = values > valueRuns * 2;
    isZeroRepeated = zeros > zeroRuns * 2;
  }
  let previous = 8;
  for (let index = 0; index < used; ) {
    const value = depths[index];
    const run = (value === 0 ? isZeroRepeated : isValueRepeated) ? getRunLength(depths, index, used) : 1;
    if (value === 0) pushZeroRepeats(codes, run);
    else {
      pushValueRepeats(codes, previous, value, run);
      previous = value;
    }
    index += run;
  }
  return codes;
};
const smoothCounts = (counts, size) => {
  let nonzeros = 0, length = size;
  for (let index = 0; index < size; index++) if (counts[index] !== 0) nonzeros++;
  if (nonzeros < 16) return;
  while (counts[length - 1] === 0) length--;
  let smallest = 1 << 30;
  for (let index = 0; index < length; index++) if (counts[index] !== 0 && counts[index] < smallest) smallest = counts[index];
  if (smallest < 4 && length - nonzeros < 6) {
    for (let index = 1; index < length - 1; index++) if (counts[index - 1] !== 0 && counts[index] === 0 && counts[index + 1] !== 0) counts[index] = 1;
  }
  if (nonzeros < 28) return;
  const isRun = new Uint8Array(length);
  for (let index = 0; index < length; ) {
    const run = getRunLength(counts, index, length);
    if (run >= (counts[index] === 0 ? 5 : 7)) TypedArrayPrototypeFill(isRun, 1, index, index + run);
    index += run;
  }
  let stride = 0, sum = 0, limit = MathFloor((256 * (counts[0] + counts[1] + counts[2])) / 3) + 420;
  for (let index = 0; index <= length; index++) {
    const distance = index === length ? 0 : 256 * counts[index] - limit + 1240;
    if (index === length || isRun[index] !== 0 || (index !== 0 && isRun[index - 1] !== 0) || distance < 0 || distance >= 2480) {
      if (stride >= 4 || (stride >= 3 && sum === 0)) {
        const count = sum === 0 ? 0 : getLarger(MathFloor((sum + (stride >> 1)) / stride), 1);
        for (let back = 1; back <= stride; back++) counts[index - back] = count;
      }
      stride = 0;
      sum = 0;
      limit = index < length - 2 ? MathFloor((256 * (counts[index] + counts[index + 1] + counts[index + 2])) / 3) + 420 : index < length ? 256 * counts[index] : 0;
    }
    stride++;
    if (index === length) break;
    sum += counts[index];
    if (stride >= 4) limit = MathFloor((256 * sum + (stride >> 1)) / stride);
    if (stride === 4) limit += 120;
  }
};
const reverseBits = (count, bits) => {
  let reversed = 0;
  for (let index = 0; index < count; index++) reversed = (reversed << 1) | ((bits >> index) & 1);
  return reversed;
};
const setSymbols = (depths, length, bits) => {
  const lengthCounts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], nextCodes = [0];
  for (let index = 0; index < length; index++) if (depths[index] !== 0) lengthCounts[depths[index]]++;
  for (let depth = 1, code = 0; depth < 16; depth++) {
    code = (code + lengthCounts[depth - 1]) << 1;
    nextCodes[depth] = code;
  }
  for (let index = 0; index < length; index++) if (depths[index] !== 0) bits[index] = reverseBits(depths[index], nextCodes[depths[index]]++);
};

const getPrefixCode = (length) => {
  let code = length >= 177 ? (length >= 753 ? 20 : 14) : length >= 41 ? 7 : 0;
  while (code < BLOCK_LENGTH_SYMBOLS - 1 && length >= PREFIX_CODE_OFFSET[code + 1]) code++;
  return code;
};
const getTypeCode = (calculator, type) => {
  const code = type === calculator.last + 1 ? 1 : type === calculator.secondLast ? 0 : type + 2;
  calculator.secondLast = calculator.last;
  calculator.last = type;
  return code;
};
const writeLength = (writer, length) => {
  const nibbles = length === 1 ? 4 : getLarger((getLog2Floor(length - 1) + 4) >> 2, 4);
  writeBits(writer, 2, nibbles - 4);
  writeBits(writer, nibbles * 4, length - 1);
};
const writeVariableLength = (writer, value) => {
  writeBits(writer, 1, value === 0 ? 0 : 1);
  if (value === 0) return;
  const bits = getLog2Floor(value);
  writeBits(writer, 3, bits);
  writeBits(writer, bits, value - (1 << bits));
};
const LENGTH_SYMBOLS = [0, 7, 3, 2, 1, 15], LENGTH_SYMBOL_BITS = [2, 4, 3, 2, 2, 4];
const writeLengthCodeLengths = (writer, codeCount, depths) => {
  let count = LENGTH_CODES;
  if (codeCount > 1) while (count > 0 && depths[LENGTH_CODE_ORDER[count - 1]] === 0) count--;
  const skipped = depths[LENGTH_CODE_ORDER[0]] !== 0 || depths[LENGTH_CODE_ORDER[1]] !== 0 ? 0 : depths[LENGTH_CODE_ORDER[2]] === 0 ? 3 : 2;
  writeBits(writer, 2, skipped);
  for (let index = skipped; index < count; index++) {
    const depth = depths[LENGTH_CODE_ORDER[index]];
    writeBits(writer, LENGTH_SYMBOL_BITS[depth], LENGTH_SYMBOLS[depth]);
  }
};
const writeSimpleTree = (writer, depths, symbols, count, maxBits) => {
  writeBits(writer, 2, 1);
  writeBits(writer, 2, count - 1);
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) {
      if (depths[symbols[second]] < depths[symbols[first]]) {
        const symbol = symbols[second];
        symbols[second] = symbols[first];
        symbols[first] = symbol;
      }
    }
  }
  for (let index = 0; index < count; index++) writeBits(writer, maxBits, symbols[index]);
  if (count === 4) writeBits(writer, 1, depths[symbols[0]] === 1 ? 1 : 0);
};
const writeTree = (writer, depths, length, tree) => {
  const codes = getLengthCodes(depths, length), counts = new Uint32Array(LENGTH_CODES);
  for (let index = 0; index < codes.lengths.length; index++) counts[codes.lengths[index]]++;
  let codeCount = 0, onlyCode = 0;
  for (let code = 0; code < LENGTH_CODES && codeCount < 2; code++) {
    if (counts[code] === 0) continue;
    if (codeCount === 0) onlyCode = code;
    codeCount++;
  }
  const lengthDepths = new Uint8Array(LENGTH_CODES), lengthBits = new Uint16Array(LENGTH_CODES);
  createDepths(counts, LENGTH_CODES, 5, tree, lengthDepths);
  setSymbols(lengthDepths, LENGTH_CODES, lengthBits);
  writeLengthCodeLengths(writer, codeCount, lengthDepths);
  if (codeCount === 1) lengthDepths[onlyCode] = 0;
  for (let index = 0; index < codes.lengths.length; index++) {
    const code = codes.lengths[index];
    writeBits(writer, lengthDepths[code], lengthBits[code]);
    if (code >= REPEAT_PREVIOUS_LENGTH) writeBits(writer, code === REPEAT_PREVIOUS_LENGTH ? 2 : 3, codes.extras[index]);
  }
};
const buildAndWriteTree = (writer, counts, length, alphabetSize, tree, depths, bits) => {
  const symbols = [0];
  let count = 0;
  for (let index = 0; index < length && count <= 4; index++) {
    if (counts[index] === 0) continue;
    if (count < 4) symbols[count] = index;
    count++;
  }
  const maxBits = alphabetSize === 1 ? 0 : getLog2Floor(alphabetSize - 1) + 1;
  if (count <= 1) {
    writeBits(writer, 4, 1);
    writeBits(writer, maxBits, symbols[0]);
    depths[symbols[0]] = 0;
    bits[symbols[0]] = 0;
    return;
  }
  TypedArrayPrototypeFill(depths, 0, 0, length);
  createDepths(counts, length, 15, tree, depths);
  setSymbols(depths, length, bits);
  if (count <= 4) writeSimpleTree(writer, depths, symbols, count, maxBits);
  else writeTree(writer, depths, length, tree);
};
const getMovedToFront = (values) => {
  const front = [], moved = [];
  let largest = 0;
  for (let index = 0; index < values.length; index++) if (values[index] > largest) largest = values[index];
  for (let value = 0; value <= largest; value++) front[value] = value;
  for (let index = 0; index < values.length; index++) {
    let place = 0;
    while (front[place] !== values[index]) place++;
    moved[index] = place;
    for (; place > 0; place--) front[place] = front[place - 1];
    front[0] = values[index];
  }
  return moved;
};
const encodeZeroRuns = (values) => {
  let longest = 0;
  for (let index = 0; index < values.length; index++) {
    if (values[index] !== 0) continue;
    const run = getRunLength(values, index, values.length);
    if (run > longest) longest = run;
    index += run - 1;
  }
  const maxPrefix = longest === 0 ? 0 : getSmaller(getLog2Floor(longest), 6), symbols = [];
  for (let index = 0; index < values.length; ) {
    if (values[index] !== 0) {
      symbols[symbols.length] = values[index++] + maxPrefix;
      continue;
    }
    let run = getRunLength(values, index, values.length);
    index += run;
    while (run !== 0) {
      if (run < 2 << maxPrefix) {
        const prefix = getLog2Floor(run);
        symbols[symbols.length] = prefix + ((run - (1 << prefix)) << 9);
        break;
      }
      symbols[symbols.length] = maxPrefix + (((1 << maxPrefix) - 1) << 9);
      run -= (2 << maxPrefix) - 1;
    }
  }
  return { maxPrefix, symbols };
};
const writeContextMap = (writer, contextMap, clusterCount, tree) => {
  writeVariableLength(writer, clusterCount - 1);
  if (clusterCount === 1) return;
  const runs = encodeZeroRuns(getMovedToFront(contextMap)), symbols = runs.symbols, maxPrefix = runs.maxPrefix;
  const size = clusterCount + maxPrefix, counts = new Uint32Array(size), depths = new Uint8Array(size), bits = new Uint16Array(size);
  for (let index = 0; index < symbols.length; index++) counts[symbols[index] & 511]++;
  writeBits(writer, 1, maxPrefix > 0 ? 1 : 0);
  if (maxPrefix > 0) writeBits(writer, 4, maxPrefix - 1);
  buildAndWriteTree(writer, counts, size, size, tree, depths, bits);
  for (let index = 0; index < symbols.length; index++) {
    const symbol = symbols[index] & 511;
    writeBits(writer, depths[symbol], bits[symbol]);
    if (symbol > 0 && symbol <= maxPrefix) writeBits(writer, symbol, symbols[index] >> 9);
  }
  writeBits(writer, 1, 1);
};
const writeTrivialContextMap = (writer, typeCount, contextBits, tree) => {
  writeVariableLength(writer, typeCount - 1);
  if (typeCount === 1) return;
  const repeatCode = contextBits - 1, size = typeCount + repeatCode;
  const counts = new Uint32Array(size), depths = new Uint8Array(size), bits = new Uint16Array(size);
  writeBits(writer, 1, 1);
  writeBits(writer, 4, repeatCode - 1);
  counts[repeatCode] = typeCount;
  counts[0] = 1;
  for (let index = contextBits; index < size; index++) counts[index] = 1;
  buildAndWriteTree(writer, counts, size, size, tree, depths, bits);
  for (let type = 0; type < typeCount; type++) {
    const code = type === 0 ? 0 : type + contextBits - 1;
    writeBits(writer, depths[code], bits[code]);
    writeBits(writer, depths[repeatCode], bits[repeatCode]);
    writeBits(writer, repeatCode, (1 << repeatCode) - 1);
  }
  writeBits(writer, 1, 1);
};

const writeBlockSwitch = (writer, encoder, length, type, isFirst) => {
  const typeCode = getTypeCode(encoder.calculator, type), lengthCode = getPrefixCode(length);
  if (!isFirst) writeBits(writer, encoder.typeDepths[typeCode], encoder.typeBits[typeCode]);
  writeBits(writer, encoder.lengthDepths[lengthCode], encoder.lengthBits[lengthCode]);
  writeBits(writer, PREFIX_CODE_BITS[lengthCode], length - PREFIX_CODE_OFFSET[lengthCode]);
};
const createBlockEncoder = (writer, histogramLength, split, tree) => {
  const typeCodes = split.typeCount + 2, calculator = { last: 1, secondLast: 0 };
  const encoder = {
    histogramLength,
    split,
    calculator: { last: 1, secondLast: 0 },
    typeDepths: new Uint8Array(typeCodes),
    typeBits: new Uint16Array(typeCodes),
    lengthDepths: new Uint8Array(BLOCK_LENGTH_SYMBOLS),
    lengthBits: new Uint16Array(BLOCK_LENGTH_SYMBOLS),
    block: 0,
    left: split.blockCount === 0 ? 0 : split.lengths[0],
    entropyStart: 0,
    depths: undefined,
    bits: undefined,
  };
  writeVariableLength(writer, split.typeCount - 1);
  if (split.typeCount === 1) return encoder;
  const typeCounts = new Uint32Array(typeCodes), lengthCounts = new Uint32Array(BLOCK_LENGTH_SYMBOLS);
  for (let index = 0; index < split.blockCount; index++) {
    const typeCode = getTypeCode(calculator, split.types[index]);
    if (index !== 0) typeCounts[typeCode]++;
    lengthCounts[getPrefixCode(split.lengths[index])]++;
  }
  buildAndWriteTree(writer, typeCounts, typeCodes, typeCodes, tree, encoder.typeDepths, encoder.typeBits);
  buildAndWriteTree(writer, lengthCounts, BLOCK_LENGTH_SYMBOLS, BLOCK_LENGTH_SYMBOLS, tree, encoder.lengthDepths, encoder.lengthBits);
  writeBlockSwitch(writer, encoder, split.lengths[0], split.types[0], true);
  return encoder;
};
const writeEntropyCodes = (writer, encoder, histograms, alphabetSize, tree) => {
  const length = encoder.histogramLength;
  encoder.depths = new Uint8Array(histograms.length * length);
  encoder.bits = new Uint16Array(histograms.length * length);
  for (let index = 0; index < histograms.length; index++) {
    buildAndWriteTree(writer, histograms[index].counts, length, alphabetSize, tree, TypedArrayPrototypeSubarray(encoder.depths, index * length, (index + 1) * length), TypedArrayPrototypeSubarray(encoder.bits, index * length, (index + 1) * length));
  }
};
const startSymbol = (writer, encoder, contextBits) => {
  if (encoder.left === 0) {
    const block = ++encoder.block, type = encoder.split.types[block];
    encoder.left = encoder.split.lengths[block];
    encoder.entropyStart = contextBits === undefined ? type * encoder.histogramLength : type << contextBits;
    writeBlockSwitch(writer, encoder, encoder.left, type, false);
  }
  encoder.left--;
};
const writeSymbol = (writer, encoder, symbol) => {
  startSymbol(writer, encoder, undefined);
  const index = encoder.entropyStart + symbol;
  writeBits(writer, encoder.depths[index], encoder.bits[index]);
};
const writeContextSymbol = (writer, encoder, symbol, context, contextMap, contextBits) => {
  startSymbol(writer, encoder, contextBits);
  const index = contextMap[encoder.entropyStart + context] * encoder.histogramLength + symbol;
  writeBits(writer, encoder.depths[index], encoder.bits[index]);
};
const writeMetaBlock = (writer, data, start, length, mask, initialByte, initialByte2, isLast, contextMode, commands, commandCount, metaBlock) => {
  const tree = createHuffmanTree(), distance = metaBlock.distance, literalMap = metaBlock.literalContextMap, distanceMap = metaBlock.distanceContextMap;
  writeBits(writer, 1, isLast ? 1 : 0);
  if (isLast) writeBits(writer, 1, 0);
  writeLength(writer, length);
  if (!isLast) writeBits(writer, 1, 0);
  const literals = createBlockEncoder(writer, LITERAL_SYMBOLS, metaBlock.literalSplit, tree);
  const prefixes = createBlockEncoder(writer, COMMAND_SYMBOLS, metaBlock.commandSplit, tree);
  const distances = createBlockEncoder(writer, distance.usedAlphabetSize, metaBlock.distanceSplit, tree);
  writeBits(writer, 2, distance.postfixBits);
  writeBits(writer, 4, distance.directCodes >> distance.postfixBits);
  for (let type = 0; type < metaBlock.literalSplit.typeCount; type++) writeBits(writer, 2, contextMode);
  if (literalMap === undefined) writeTrivialContextMap(writer, metaBlock.literalHistograms.length, LITERAL_CONTEXT_BITS, tree);
  else writeContextMap(writer, literalMap, metaBlock.literalHistograms.length, tree);
  if (distanceMap === undefined) writeTrivialContextMap(writer, metaBlock.distanceHistograms.length, DISTANCE_CONTEXT_BITS, tree);
  else writeContextMap(writer, distanceMap, metaBlock.distanceHistograms.length, tree);
  writeEntropyCodes(writer, literals, metaBlock.literalHistograms, LITERAL_SYMBOLS, tree);
  writeEntropyCodes(writer, prefixes, metaBlock.commandHistograms, COMMAND_SYMBOLS, tree);
  writeEntropyCodes(writer, distances, metaBlock.distanceHistograms, distance.alphabetSize, tree);
  let position = start, previousByte = initialByte, previousByte2 = initialByte2;
  for (let index = 0; index < commandCount; index++) {
    const command = commands[index], copyLength = getCopyLength(command), lengthCode = getCopyLengthCode(command);
    const insertCode = getInsertCode(command.insertLength), copyCode = getCopyCode(lengthCode);
    writeSymbol(writer, prefixes, command.prefix);
    writeBits(writer, INSERT_EXTRA[insertCode], command.insertLength - INSERT_BASE[insertCode]);
    writeBits(writer, COPY_EXTRA[copyCode], lengthCode - COPY_BASE[copyCode]);
    for (let left = command.insertLength; left !== 0; left--) {
      const literal = data[position++ & mask];
      if (literalMap === undefined) writeSymbol(writer, literals, literal);
      else writeContextSymbol(writer, literals, literal, getContext(contextMode, previousByte, previousByte2), literalMap, LITERAL_CONTEXT_BITS);
      previousByte2 = previousByte;
      previousByte = literal;
    }
    if (copyLength === 0) continue;
    position += copyLength;
    previousByte2 = data[(position - 2) & mask];
    previousByte = data[(position - 1) & mask];
    if (command.prefix < 128) continue;
    if (distanceMap === undefined) writeSymbol(writer, distances, command.distancePrefix & 0x3ff);
    else writeContextSymbol(writer, distances, command.distancePrefix & 0x3ff, getDistanceContext(command), distanceMap, DISTANCE_CONTEXT_BITS);
    writeBits(writer, command.distancePrefix >> 10, command.distanceExtra);
  }
  if (isLast) padToByte(writer);
};
const writeUncompressedMetaBlock = (writer, isLast, data, start, mask, length) => {
  writeBits(writer, 1, 0);
  writeLength(writer, length);
  writeBits(writer, 1, 1);
  padToByte(writer);
  const first = getSmaller(length, mask + 1 - (start & mask));
  copyBytes(writer.bytes, writer.position >> 3, data, start & mask, first);
  copyBytes(writer.bytes, (writer.position >> 3) + first, data, 0, length - first);
  writer.position += length << 3;
  writer.bytes[writer.position >> 3] = 0;
  if (!isLast) return;
  writeBits(writer, 1, 1);
  writeBits(writer, 1, 1);
  padToByte(writer);
};

const indexSuffixes = (suffixes) => {
  const index = [];
  for (let position = 0; position < suffixes.length; position += 2) {
    const first = StringPrototypeCharCodeAt(suffixes[position], 0);
    index[first] ??= [];
    index[first][index[first].length] = { text: suffixes[position], transform: suffixes[position + 1] };
  }
  return index;
};
const WORD_SUFFIXES = indexSuffixes([" ", 1, " a ", 28, " as ", 46, " at ", 60, " and ", 10, " by ", 38, " in ", 16, " is ", 47, " for ", 25, " from ", 37, " of ", 8, " on ", 45, " not ", 80, " the ", 5, " that ", 29, " to ", 17, " with ", 35, '"', 19, '">', 21, ".", 20, ". ", 31, ". The ", 43, ". This ", 75, ",", 76, ", ", 14, "\n", 22, "\n\t", 50, "]", 24, "'", 36, ":", 51, "(", 57, '="', 70, "='", 86, "al ", 84, "ed ", 53, "er ", 82, "est ", 95, "ful ", 90, "ive ", 92, "ize ", 100, "less ", 93, "ly ", 61, "ous ", 106]);
const CAPITAL_SUFFIXES = [
  undefined,
  indexSuffixes([" ", 4, '"', 66, '">', 69, ".", 79, ". ", 88, ",", 99, ", ", 58, "'", 74, "(", 78, '="', 104, "='", 108]),
  indexSuffixes([" ", 68, '"', 87, '">', 97, ".", 101, ". ", 114, ",", 112, ", ", 107, "'", 94, "(", 113, '="', 105, "='", 116]),
];
const SPACED_SUFFIXES = [
  indexSuffixes([" ", 2, "(", 89, ",", 103, ", ", 33, ".", 71, ". ", 52, '="', 81, "='", 98]),
  indexSuffixes([" ", 15, ",", 109, ", ", 65, ".", 96, ". ", 91, '="', 118, "='", 120]),
  indexSuffixes([" ", 83, ", ", 111, ".", 115, ". ", 117, '="', 110, "='", 119]),
];
const DOTTED_SUFFIXES = indexSuffixes([" ", 77, "(", 67]);
const CAPITAL_TRANSFORMS = [0, 9, 44], SPACED_TRANSFORMS = [6, 30, 85];
const MAX_WORD_MATCH = 37, NO_WORD_MATCH = 0xfffffff;
const readTable = (table, index) => StringPrototypeCharCodeAt(table, index) - 32;
const startsWithText = (data, start, text) => {
  for (let index = 0; index < text.length; index++) if (data[start + index] !== StringPrototypeCharCodeAt(text, index)) return false;
  return true;
};
const getWordMatchLength = (wordStart, data, start, limit) => {
  let length = 0;
  while (length < limit && StringPrototypeCharCodeAt(WORDS, wordStart + length) === data[start + length]) length++;
  return length;
};
const addWordMatch = (matches, word, transform, length) => {
  const match = ((word.id + transform * 2 ** WORD_BITS[word.length]) * 32 + word.length) >>> 0;
  if (match < matches[length]) matches[length] = match;
};
const addSuffixMatches = (matches, word, suffixes, data, start, length) => {
  const candidates = suffixes[data[start]];
  if (candidates === undefined) return;
  for (let index = 0; index < candidates.length; index++) if (startsWithText(data, start, candidates[index].text)) addWordMatch(matches, word, candidates[index].transform, length + candidates[index].text.length);
};
const getWord = (index) => {
  const packed = readTable(STATIC_KINDS, index), length = packed & 31;
  const id = readTable(STATIC_WORDS, index);
  return { id, length, capitals: packed >> 6, isLast: (packed & 32) !== 0, start: WORD_OFFSETS[length] + length * id };
};
const isWordMatch = (word, data, start, maxLength) => {
  if (word.length > maxLength) return false;
  for (let index = 0; index < word.length; index++) {
    const byte = StringPrototypeCharCodeAt(WORDS, word.start + index), isLower = byte >= 97 && byte <= 122;
    if (word.capitals === 1 && index === 0 && !isLower) return false;
    if ((isLower && (word.capitals === 2 || (word.capitals === 1 && index === 0)) ? byte ^ 32 : byte) !== data[start + index]) return false;
  }
  return true;
};
const findPlainWordMatches = (word, data, start, minLength, maxLength, matches) => {
  const length = word.length, matched = getWordMatchLength(word.start, data, start, getSmaller(length, maxLength));
  let isFound = matched >= length - 1;
  if (matched === length) addWordMatch(matches, word, 0, length);
  if (isFound) {
    addWordMatch(matches, word, 12, length - 1);
    if (length + 2 < maxLength && startsWithText(data, start + length - 1, "ing ")) addWordMatch(matches, word, 49, length + 3);
  }
  const longest = getSmaller(matched, length - 2);
  for (let cutLength = getLarger(minLength, length - 9); cutLength <= longest; cutLength++) {
    addWordMatch(matches, word, CUTOFF_TRANSFORMS[length - cutLength], cutLength);
    isFound = true;
  }
  if (matched === length && length + 6 < maxLength) addSuffixMatches(matches, word, WORD_SUFFIXES, data, start + length, length);
  return isFound;
};
const CUTOFF_TRANSFORMS = [0, 12, 27, 23, 42, 63, 56, 48, 59, 64];
const findStaticMatches = (data, start, minLength, maxLength, matches) => {
  let isFound = false;
  for (let index = readTable(STATIC_BUCKETS, hash32(data, start, 15)), isDone = index === 0; !isDone; index++) {
    const word = getWord(index), length = word.length;
    isDone = word.isLast;
    if (word.capitals === 0) {
      if (findPlainWordMatches(word, data, start, minLength, maxLength, matches)) isFound = true;
    } else if (isWordMatch(word, data, start, maxLength)) {
      addWordMatch(matches, word, CAPITAL_TRANSFORMS[word.capitals], length);
      isFound = true;
      if (length + 1 < maxLength) addSuffixMatches(matches, word, CAPITAL_SUFFIXES[word.capitals], data, start + length, length);
    }
  }
  const first = data[start], second = data[start + 1], isSpace = first === 32;
  if (maxLength >= 5 && (isSpace || first === 46)) {
    for (let index = readTable(STATIC_BUCKETS, hash32(data, start + 1, 15)), isDone = index === 0; !isDone; index++) {
      const word = getWord(index), length = word.length;
      isDone = word.isLast;
      if ((!isSpace && word.capitals !== 0) || !isWordMatch(word, data, start + 1, maxLength - 1)) continue;
      addWordMatch(matches, word, isSpace ? SPACED_TRANSFORMS[word.capitals] : 32, length + 1);
      isFound = true;
      if (length + 2 < maxLength) addSuffixMatches(matches, word, isSpace ? SPACED_SUFFIXES[word.capitals] : DOTTED_SUFFIXES, data, start + length + 1, length + 1);
    }
  }
  const isNoBreakSpace = first === 0xc2 && second === 0xa0;
  if (maxLength >= 6 && (isNoBreakSpace || (second === 32 && (first === 101 || first === 115 || first === 44)))) {
    for (let index = readTable(STATIC_BUCKETS, hash32(data, start + 2, 15)), isDone = index === 0; !isDone; index++) {
      const word = getWord(index), length = word.length;
      isDone = word.isLast;
      if (word.capitals !== 0 || !isWordMatch(word, data, start + 2, maxLength - 2)) continue;
      if (isNoBreakSpace) {
        addWordMatch(matches, word, 102, length + 2);
        isFound = true;
      } else if (length + 2 < maxLength && data[start + length + 2] === 32) {
        addWordMatch(matches, word, first === 101 ? 18 : first === 115 ? 7 : 13, length + 3);
        isFound = true;
      }
    }
  }
  if (maxLength >= 9 && (startsWithText(data, start, " the ") || startsWithText(data, start, ".com/"))) {
    for (let index = readTable(STATIC_BUCKETS, hash32(data, start + 5, 15)), isDone = index === 0; !isDone; index++) {
      const word = getWord(index), length = word.length;
      isDone = word.isLast;
      if (word.capitals !== 0 || !isWordMatch(word, data, start + 5, maxLength - 5)) continue;
      addWordMatch(matches, word, isSpace ? 41 : 72, length + 5);
      isFound = true;
      if (!isSpace || length + 8 >= maxLength || !startsWithText(data, start + length + 5, " of ")) continue;
      addWordMatch(matches, word, 62, length + 9);
      if (length + 12 < maxLength && startsWithText(data, start + length + 9, "the ")) addWordMatch(matches, word, 73, length + 13);
    }
  }
  return isFound;
};

const createTreeHasher = (params, isOneShot, inputSize) => {
  const windowMask = 2 ** params.windowBits - 1;
  const invalid = 2 ** 32 - windowMask;
  const nodeCount = isOneShot && inputSize <= windowMask ? inputSize : windowMask + 1;
  return { windowMask, invalid, buckets: TypedArrayPrototypeFill(new Uint32Array(1 << 17), invalid), forest: new Uint32Array(2 * nodeCount) };
};
const pushMatch = (matches, distance, lengthAndCode) => {
  matches.distances[matches.count] = distance;
  matches.lengths[matches.count++] = lengthAndCode;
};
const findTreeMatches = (hasher, data, current, mask, maxLength, maxBackward, shortest, matches) => {
  const start = current & mask, windowMask = hasher.windowMask, buckets = hasher.buckets, forest = hasher.forest;
  const comparedLength = getSmaller(maxLength, 128), isRerooted = maxLength >= 128, key = hash32(data, start, 17);
  let previous = buckets[key], left = 2 * (current & windowMask), right = left + 1, longest = shortest, leftLength = 0, rightLength = 0;
  if (isRerooted) buckets[key] = current;
  for (let depth = 64; ; depth--) {
    const backward = current - previous;
    if (backward <= 0 || backward > maxBackward || depth === 0) {
      if (isRerooted) forest[left] = forest[right] = hasher.invalid;
      return longest;
    }
    const previousStart = previous & mask, sameLength = getSmaller(leftLength, rightLength), child = 2 * (previous & windowMask);
    const length = sameLength + getMatchLength(data, start + sameLength, data, previousStart + sameLength, maxLength - sameLength);
    if (matches !== undefined && length > longest) {
      longest = length;
      pushMatch(matches, backward, length << 5);
    }
    if (length >= comparedLength) {
      if (isRerooted) {
        forest[left] = forest[child];
        forest[right] = forest[child + 1];
      }
      return longest;
    }
    if (data[start + length] > data[previousStart + length]) {
      leftLength = length;
      if (isRerooted) forest[left] = previous;
      left = child + 1;
      previous = forest[left];
    } else {
      rightLength = length;
      if (isRerooted) forest[right] = previous;
      right = child;
      previous = forest[right];
    }
  }
};
const findAllMatches = (hasher, data, mask, current, maxLength, maxBackward, params, matches) => {
  const start = current & mask, stop = getLarger(current - (params.quality === 11 ? 64 : 16), 0);
  let longest = 1;
  for (let previous = current - 1; previous > stop && longest <= 2 && current - previous <= maxBackward; previous--) {
    const previousStart = previous & mask;
    if (data[start] !== data[previousStart] || data[start + 1] !== data[previousStart + 1]) continue;
    const length = getMatchLength(data, previousStart, data, start, maxLength);
    if (length > longest) {
      longest = length;
      pushMatch(matches, current - previous, length << 5);
    }
  }
  if (longest < maxLength) longest = findTreeMatches(hasher, data, current, mask, maxLength, maxBackward, longest, matches);
  const wordMatches = [], minLength = getLarger(4, longest + 1);
  for (let length = 0; length <= MAX_WORD_MATCH; length++) wordMatches[length] = NO_WORD_MATCH;
  if (!findStaticMatches(data, start, minLength, maxLength, wordMatches)) return;
  for (let length = minLength; length <= getSmaller(MAX_WORD_MATCH, maxLength); length++) {
    if (wordMatches[length] >= NO_WORD_MATCH) continue;
    const distance = maxBackward + (wordMatches[length] >>> 5) + 1, code = wordMatches[length] & 31;
    if (distance <= params.distance.maxDistance) pushMatch(matches, distance, (length << 5) | (length === code ? 0 : code));
  }
};
const storeTreePosition = (hasher, data, mask, position) => findTreeMatches(hasher, data, position, mask, 128, hasher.windowMask - WINDOW_GAP + 1, 0, undefined);
const storeTreeRange = (hasher, data, mask, start, end) => {
  const last = start + 63 <= end ? end - 63 : start;
  if (start + 512 <= last) for (let position = start; position < last; position += 8) storeTreePosition(hasher, data, mask, position);
  for (let position = last; position < end; position++) storeTreePosition(hasher, data, mask, position);
};
const stitchTree = (hasher, length, position, data, mask) => {
  if (length < 3 || position < 128) return;
  const start = position - 127, end = getSmaller(position, start + length);
  for (let index = start; index < end; index++) findTreeMatches(hasher, data, index, mask, 128, hasher.windowMask - getLarger(WINDOW_GAP - 1, position - index), 0, undefined);
};

const getUtf8Position = (last, byte, limit) => (byte < 128 ? 0 : byte >= 192 ? getSmaller(1, limit) : last < 0xe0 ? 0 : getSmaller(2, limit));
const getUtf8Level = (data, start, length, mask) => {
  const counts = [0, 0, 0];
  for (let index = 0, last = 0; index < length; index++) {
    const byte = data[(start + index) & mask];
    counts[getUtf8Position(last, byte, 2)]++;
    last = byte;
  }
  return counts[1] + counts[2] < 25 ? 0 : 1;
};
const getUtf8Length = (data, start, size) => {
  const first = data[start];
  if (first < 0x80 && first > 0) return 1;
  const second = data[start + 1];
  if (size > 1 && (first & 0xe0) === 0xc0 && (second & 0xc0) === 0x80 && (((first & 0x1f) << 6) | (second & 0x3f)) > 0x7f) return 2;
  const third = data[start + 2];
  if (size > 2 && (first & 0xf0) === 0xe0 && (second & 0xc0) === 0x80 && (third & 0xc0) === 0x80 && (((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f)) > 0x7ff) return 3;
  const fourth = data[start + 3];
  if (size > 3 && (first & 0xf8) === 0xf0 && (second & 0xc0) === 0x80 && (third & 0xc0) === 0x80 && (fourth & 0xc0) === 0x80) {
    const symbol = ((first & 7) << 18) | ((second & 0x3f) << 12) | ((third & 0x3f) << 6) | (fourth & 0x3f);
    if (symbol > 0xffff && symbol <= 0x10ffff) return 4;
  }
  return 0;
};
const isMostlyUtf8 = (data, start, mask, length) => {
  let utf8 = 0;
  for (let index = 0; index < length; ) {
    const size = getUtf8Length(data, (start + index) & mask, length - index);
    utf8 += size;
    index += size === 0 ? 1 : size;
  }
  return utf8 > 0.75 * length;
};
const getLiteralCost = (total, count, base) => {
  const cost = getLog2(total) - getLog2(count === 0 ? 1 : count) + base;
  return cost < 1 ? cost * 0.5 + 0.5 : cost;
};
const estimateUtf8Costs = (data, start, length, mask, costs) => {
  const level = getUtf8Level(data, start, length, mask), histogram = new Uint32Array(768), totals = [0, 0, 0], half = 495;
  const getByte = (index) => (index < 0 ? 0 : data[(start + index) & mask]);
  const getPosition = (index) => getUtf8Position(getByte(index - 2), getByte(index - 1), level);
  for (let index = 0; index < getSmaller(half, length); index++) {
    const place = getPosition(index);
    histogram[256 * place + getByte(index)]++;
    totals[place]++;
  }
  for (let index = 0; index < length; index++) {
    if (index >= half) {
      const place = getPosition(index - half);
      histogram[256 * place + getByte(index - half)]--;
      totals[place]--;
    }
    if (index + half < length) {
      const place = getPosition(index + half);
      histogram[256 * place + getByte(index + half)]++;
      totals[place]++;
    }
    const place = getPosition(index);
    const cost = getLiteralCost(totals[place], histogram[256 * place + getByte(index)], 0.02905);
    costs[index + 1] = index < 2000 ? cost + (0.35 + (0.35 / 2000) * index) : cost;
  }
};
const estimateLiteralCosts = (data, start, length, mask, costs) => {
  if (isMostlyUtf8(data, start, mask, length)) {
    estimateUtf8Costs(data, start, length, mask, costs);
    return;
  }
  const histogram = new Uint32Array(256), half = 2000;
  let total = getSmaller(half, length);
  for (let index = 0; index < total; index++) histogram[data[(start + index) & mask]]++;
  for (let index = 0; index < length; index++) {
    if (index >= half) {
      histogram[data[(start + index - half) & mask]]--;
      total--;
    }
    if (index + half < length) {
      histogram[data[(start + index + half) & mask]]++;
      total++;
    }
    costs[index + 1] = getLiteralCost(total, histogram[data[(start + index) & mask]], 0.029);
  }
};

const CACHE_INDEXES = [0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], CACHE_OFFSETS = [0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3];
const createNodes = (count) => ({
  lengths: new Uint32Array(count),
  distances: new Uint32Array(count),
  inserts: new Uint32Array(count),
  costs: new Float32Array(count),
  links: new Uint32Array(count),
});
const resetNodes = (nodes) => {
  TypedArrayPrototypeFill(nodes.lengths, 1);
  TypedArrayPrototypeFill(nodes.distances, 0);
  TypedArrayPrototypeFill(nodes.inserts, 0);
  TypedArrayPrototypeFill(nodes.costs, NO_COST);
  nodes.lengths[0] = 0;
  nodes.costs[0] = 0;
};
const getNodeLength = (nodes, node) => nodes.lengths[node] & 0x1ffffff;
const getNodeInsert = (nodes, node) => nodes.inserts[node] & 0x7ffffff;
const getNodeDistanceCode = (nodes, node) => {
  const shortCode = nodes.inserts[node] >>> 27;
  return shortCode === 0 ? nodes.distances[node] + SHORT_DISTANCE_CODES - 1 : shortCode - 1;
};
const createCostModel = (distance, length) => ({
  length,
  distanceSize: distance.usedAlphabetSize,
  commandCosts: new Float32Array(COMMAND_SYMBOLS),
  distanceCosts: new Float32Array(distance.usedAlphabetSize),
  literalCosts: new Float32Array(length + 2),
  lowestCommandCost: 0,
});
const setCosts = (counts, size, isLiteral, costs) => {
  let sum = 0, missing = 0;
  for (let index = 0; index < size; index++) {
    sum += counts[index];
    if (counts[index] === 0) missing++;
  }
  const logSum = MathFround(getLog2(sum)), missingCost = MathFround(MathFround(getLog2(isLiteral ? sum : sum + missing)) + 2);
  for (let index = 0; index < size; index++) costs[index] = counts[index] === 0 ? missingCost : getLarger(MathFround(logSum - MathFround(getLog2(counts[index]))), 1);
};
const addUpLiteralCosts = (model, getCost) => {
  const literalCosts = model.literalCosts;
  let carry = 0;
  for (let index = 0; index < model.length; index++) {
    carry = MathFround(carry + getCost(index));
    literalCosts[index + 1] = literalCosts[index] + carry;
    carry = MathFround(carry - MathFround(literalCosts[index + 1] - literalCosts[index]));
  }
};
const setCostsFromCommands = (model, start, data, mask, commands, firstCommand, commandCount, lastInsertLength) => {
  const literals = new Uint32Array(LITERAL_SYMBOLS), prefixes = new Uint32Array(COMMAND_SYMBOLS), distances = new Uint32Array(DISTANCE_SYMBOLS), literalCosts = new Float32Array(LITERAL_SYMBOLS);
  let position = start - lastInsertLength;
  for (let index = firstCommand; index < firstCommand + commandCount; index++) {
    const command = commands[index];
    prefixes[command.prefix]++;
    if (command.prefix >= 128) distances[command.distancePrefix & 0x3ff]++;
    for (let left = command.insertLength; left > 0; left--) literals[data[position++ & mask]]++;
    position += getCopyLength(command);
  }
  setCosts(literals, LITERAL_SYMBOLS, true, literalCosts);
  setCosts(prefixes, COMMAND_SYMBOLS, false, model.commandCosts);
  setCosts(distances, model.distanceSize, false, model.distanceCosts);
  let lowest = NO_COST;
  for (let index = 0; index < COMMAND_SYMBOLS; index++) lowest = getSmaller(lowest, model.commandCosts[index]);
  model.lowestCommandCost = lowest;
  addUpLiteralCosts(model, (index) => literalCosts[data[(start + index) & mask]]);
};
const setCostsFromLiterals = (model, start, data, mask) => {
  const literalCosts = model.literalCosts;
  estimateLiteralCosts(data, start, model.length, mask, literalCosts);
  addUpLiteralCosts(model, (index) => literalCosts[index + 1]);
  for (let index = 0; index < COMMAND_SYMBOLS; index++) model.commandCosts[index] = getLog2(11 + index);
  for (let index = 0; index < model.distanceSize; index++) model.distanceCosts[index] = getLog2(20 + index);
  model.lowestCommandCost = MathFround(getLog2(11));
};
const getLiteralCosts = (model, start, end) => MathFround(model.literalCosts[end] - model.literalCosts[start]);

const createStartQueue = () => ({ entries: [], count: 0 });
const pushStart = (queue, entry) => {
  let offset = ~queue.count++ & 7;
  const entries = queue.entries, length = getSmaller(queue.count, 8);
  entries[offset] = entry;
  for (let index = 1; index < length; index++) {
    const next = (offset + 1) & 7;
    if (entries[offset].costDiff > entries[next].costDiff) {
      const larger = entries[offset];
      entries[offset] = entries[next];
      entries[next] = larger;
    }
    offset = next;
  }
};
const getStart = (queue, index) => queue.entries[(index - queue.count) & 7];
const getMinimumCopyLength = (startCost, nodes, byteCount, position) => {
  let lowest = startCost, length = 2, bucket = 4, offset = 10;
  while (position + length <= byteCount && nodes.costs[position + length] <= lowest) {
    if (++length === offset) {
      lowest = MathFround(lowest + 1);
      offset += bucket;
      bucket *= 2;
    }
  }
  return length;
};
const getDistanceShortcut = (blockStart, position, maxBackward, nodes) => {
  if (position === 0) return 0;
  const copyLength = getNodeLength(nodes, position), distance = nodes.distances[position];
  if (distance + copyLength <= blockStart + position && distance <= maxBackward && getNodeDistanceCode(nodes, position) > 0) return position;
  return nodes.links[position - copyLength - getNodeInsert(nodes, position)];
};
const getDistanceCache = (position, firstCache, nodes) => {
  const cache = [];
  for (let node = nodes.links[position]; cache.length < 4 && node > 0; node = nodes.links[node - getNodeLength(nodes, node) - getNodeInsert(nodes, node)]) cache[cache.length] = nodes.distances[node];
  for (let index = 0; cache.length < 4; index++) cache[cache.length] = firstCache[index];
  return cache;
};
const evaluateNode = (blockStart, position, maxBackward, firstCache, model, queue, nodes) => {
  const cost = nodes.costs[position], literalCosts = getLiteralCosts(model, 0, position);
  nodes.links[position] = getDistanceShortcut(blockStart, position, maxBackward, nodes);
  if (cost <= literalCosts) pushStart(queue, { position, cost, costDiff: MathFround(cost - literalCosts), distanceCache: getDistanceCache(position, firstCache, nodes) });
};
const setNodeCost = (nodes, position, start, length, lengthCode, distance, shortCode, cost) => {
  const node = position + length;
  nodes.lengths[node] = length | ((length + 9 - lengthCode) << 25);
  nodes.distances[node] = distance;
  nodes.inserts[node] = (shortCode << 27) | (position - start);
  nodes.costs[node] = cost;
};
const updateNodes = (byteCount, blockStart, position, data, mask, params, maxBackward, firstCache, matches, firstMatch, matchCount, model, queue, nodes) => {
  const current = blockStart + position, start = current & mask, maxDistance = getSmaller(current, maxBackward), maxLength = byteCount - position;
  const maxZopfliLength = params.quality <= 10 ? 150 : 325, candidates = params.quality <= 10 ? 1 : 5, commandCosts = model.commandCosts;
  let longest = 0;
  evaluateNode(blockStart, position, maxBackward, firstCache, model, queue, nodes);
  const first = getStart(queue, 0);
  const minLength = getMinimumCopyLength(MathFround(MathFround(first.cost + model.lowestCommandCost) + getLiteralCosts(model, first.position, position)), nodes, byteCount, position);
  for (let candidate = 0; candidate < candidates && candidate < getSmaller(queue.count, 8); candidate++) {
    const entry = getStart(queue, candidate), insertCode = getInsertCode(position - entry.position);
    const baseCost = MathFround(MathFround(entry.costDiff + INSERT_EXTRA[insertCode]) + getLiteralCosts(model, 0, position));
    let bestLength = minLength - 1;
    for (let short = 0; short < SHORT_DISTANCE_CODES && bestLength < maxLength; short++) {
      const backward = entry.distanceCache[CACHE_INDEXES[short]] + CACHE_OFFSETS[short];
      if (start + bestLength > mask) break;
      if (backward <= 0 || backward > maxDistance) continue;
      const previousStart = (current - backward) & mask;
      if (previousStart + bestLength > mask || data[start + bestLength] !== data[previousStart + bestLength]) continue;
      const length = getMatchLength(data, previousStart, data, start, maxLength);
      const distanceCost = MathFround(baseCost + model.distanceCosts[short]);
      for (let copyLength = bestLength + 1; copyLength <= length; copyLength++) {
        const copyCode = getCopyCode(copyLength), prefix = combineLengthCodes(insertCode, copyCode, short === 0);
        const cost = MathFround(MathFround((prefix < 128 ? baseCost : distanceCost) + COPY_EXTRA[copyCode]) + commandCosts[prefix]);
        if (cost < nodes.costs[position + copyLength]) {
          setNodeCost(nodes, position, entry.position, copyLength, copyLength, backward, short + 1, cost);
          if (copyLength > longest) longest = copyLength;
        }
        bestLength = copyLength;
      }
    }
    if (candidate >= 2) continue;
    let copyLength = minLength;
    for (let match = firstMatch; match < firstMatch + matchCount; match++) {
      const distance = matches.distances[match], packed = matches.lengths[match], matchLength = packed >>> 5, wordLength = packed & 31;
      const isWord = distance > maxDistance, symbol = getDistancePrefix(distance + SHORT_DISTANCE_CODES - 1, params.distance);
      const distanceCost = MathFround(MathFround(baseCost + (symbol >> 10)) + model.distanceCosts[symbol & 0x3ff]);
      if (copyLength < matchLength && (isWord || matchLength > maxZopfliLength)) copyLength = matchLength;
      for (; copyLength <= matchLength; copyLength++) {
        const lengthCode = isWord ? (wordLength === 0 ? matchLength : wordLength) : copyLength, copyCode = getCopyCode(lengthCode);
        const cost = MathFround(MathFround(distanceCost + COPY_EXTRA[copyCode]) + commandCosts[combineLengthCodes(insertCode, copyCode, false)]);
        if (cost < nodes.costs[position + copyLength]) {
          setNodeCost(nodes, position, entry.position, copyLength, lengthCode, distance, 0, cost);
          if (copyLength > longest) longest = copyLength;
        }
      }
    }
  }
  return longest;
};
const linkShortestPath = (byteCount, nodes) => {
  let index = byteCount, count = 0;
  while (getNodeInsert(nodes, index) === 0 && nodes.lengths[index] === 1) index--;
  nodes.links[index] = NO_INDEX;
  while (index !== 0) {
    const length = getNodeLength(nodes, index) + getNodeInsert(nodes, index);
    index -= length;
    nodes.links[index] = length;
    count++;
  }
  return count;
};
const createZopfliCommands = (encoder, byteCount, blockStart, nodes, firstCommand) => {
  const params = encoder.params, maxBackward = 2 ** params.windowBits - WINDOW_GAP, cache = encoder.distanceCache;
  let position = 0, offset = nodes.links[0];
  for (let index = firstCommand; offset !== NO_INDEX; index++) {
    const node = position + offset, copyLength = getNodeLength(nodes, node), nodeInsert = getNodeInsert(nodes, node);
    let insertLength = nodeInsert;
    position += nodeInsert;
    offset = nodes.links[node];
    if (index === firstCommand) {
      insertLength += encoder.lastInsertLength;
      encoder.lastInsertLength = 0;
    }
    const distance = nodes.distances[node], distanceCode = getNodeDistanceCode(nodes, node);
    encoder.commands[index] = createCommand(params.distance, insertLength, copyLength, 9 - (nodes.lengths[node] >>> 25), distanceCode);
    if (distance <= getSmaller(blockStart + position, maxBackward) && distanceCode > 0) {
      cache[3] = cache[2];
      cache[2] = cache[1];
      cache[1] = cache[0];
      cache[0] = distance;
    }
    encoder.literalCount += insertLength;
    position += copyLength;
  }
  encoder.lastInsertLength += byteCount - position;
};
const createMatches = (size) => ({ distances: new Uint32Array(size), lengths: new Uint32Array(size), count: 0 });
const growMatches = (matches, size) => {
  let capacity = TypedArrayPrototypeGetLength(matches.distances);
  if (size <= capacity) return;
  while (capacity < size) capacity *= 2;
  const distances = new Uint32Array(capacity), lengths = new Uint32Array(capacity);
  TypedArrayPrototypeSet(distances, matches.distances);
  TypedArrayPrototypeSet(lengths, matches.lengths);
  matches.distances = distances;
  matches.lengths = lengths;
};
const createZopfliReferences = (encoder, byteCount, blockStart, data, mask) => {
  const params = encoder.params, hasher = encoder.hasher, cache = encoder.distanceCache, maxBackward = 2 ** params.windowBits - WINDOW_GAP;
  const nodes = createNodes(byteCount + 1), model = createCostModel(params.distance, byteCount), queue = createStartQueue(), matches = createMatches(384);
  const storeEnd = byteCount >= 128 ? blockStart + byteCount - 127 : blockStart;
  resetNodes(nodes);
  setCostsFromLiterals(model, blockStart, data, mask);
  for (let index = 0; index + 3 < byteCount; index++) {
    const position = blockStart + index;
    matches.count = 0;
    findAllMatches(hasher, data, mask, position, byteCount - index, getSmaller(position, maxBackward), params, matches);
    const last = matches.count - 1;
    if (last >= 0 && matches.lengths[last] >>> 5 > 150) {
      matches.distances[0] = matches.distances[last];
      matches.lengths[0] = matches.lengths[last];
      matches.count = 1;
    }
    const updated = updateNodes(byteCount, blockStart, index, data, mask, params, maxBackward, cache, matches, 0, matches.count, model, queue, nodes);
    let skipped = updated < 16384 ? 0 : updated;
    if (matches.count === 1 && matches.lengths[0] >>> 5 > 150) skipped = getLarger(matches.lengths[0] >>> 5, skipped);
    if (skipped <= 1) continue;
    storeTreeRange(hasher, data, mask, position + 1, getSmaller(position + skipped, storeEnd));
    for (skipped--; skipped > 0; skipped--) {
      if (++index + 3 >= byteCount) break;
      evaluateNode(blockStart, index, maxBackward, cache, model, queue, nodes);
    }
  }
  const count = linkShortestPath(byteCount, nodes);
  createZopfliCommands(encoder, byteCount, blockStart, nodes, encoder.commandCount);
  encoder.commandCount += count;
};
const iterateZopfli = (byteCount, blockStart, data, mask, params, cache, model, matchCounts, matches, nodes) => {
  const maxBackward = 2 ** params.windowBits - WINDOW_GAP, queue = createStartQueue();
  let match = 0;
  for (let index = 0; index + 3 < byteCount; index++) {
    const count = matchCounts[index];
    const updated = updateNodes(byteCount, blockStart, index, data, mask, params, maxBackward, cache, matches, match, count, model, queue, nodes);
    let skipped = updated < 16384 ? 0 : updated;
    match += count;
    if (count === 1 && matches.lengths[match - 1] >>> 5 > 325) skipped = getLarger(matches.lengths[match - 1] >>> 5, skipped);
    for (skipped--; skipped > 0; skipped--) {
      if (++index + 3 >= byteCount) break;
      evaluateNode(blockStart, index, maxBackward, cache, model, queue, nodes);
      match += matchCounts[index];
    }
  }
  return linkShortestPath(byteCount, nodes);
};
const createHqZopfliReferences = (encoder, byteCount, blockStart, data, mask) => {
  const params = encoder.params, hasher = encoder.hasher, maxBackward = 2 ** params.windowBits - WINDOW_GAP;
  const matchCounts = new Uint32Array(byteCount), matches = createMatches(getLarger(4 * byteCount, 128));
  const storeEnd = byteCount >= 128 ? blockStart + byteCount - 127 : blockStart;
  for (let index = 0; index + 3 < byteCount; index++) {
    const position = blockStart + index, firstMatch = matches.count;
    growMatches(matches, firstMatch + 128);
    findAllMatches(hasher, data, mask, position, byteCount - index, getSmaller(position, maxBackward), params, matches);
    matchCounts[index] = matches.count - firstMatch;
    if (matchCounts[index] === 0) continue;
    const last = matches.count - 1, matchLength = matches.lengths[last] >>> 5;
    if (matchLength <= 325) continue;
    matches.distances[firstMatch] = matches.distances[last];
    matches.lengths[firstMatch] = matches.lengths[last];
    matches.count = firstMatch + 1;
    matchCounts[index] = 1;
    storeTreeRange(hasher, data, mask, position + 1, getSmaller(position + matchLength, storeEnd));
    index += matchLength - 1;
  }
  const literalCount = encoder.literalCount, lastInsertLength = encoder.lastInsertLength, commandCount = encoder.commandCount, cache = TypedArrayPrototypeSlice(encoder.distanceCache);
  const nodes = createNodes(byteCount + 1), model = createCostModel(params.distance, byteCount);
  for (let round = 0; round < 2; round++) {
    resetNodes(nodes);
    if (round === 0) setCostsFromLiterals(model, blockStart, data, mask);
    else setCostsFromCommands(model, blockStart, data, mask, encoder.commands, commandCount, encoder.commandCount - commandCount, lastInsertLength);
    encoder.literalCount = literalCount;
    encoder.lastInsertLength = lastInsertLength;
    TypedArrayPrototypeSet(encoder.distanceCache, cache);
    encoder.commandCount = commandCount + iterateZopfli(byteCount, blockStart, data, mask, params, encoder.distanceCache, model, matchCounts, matches, nodes);
    createZopfliCommands(encoder, byteCount, blockStart, nodes, commandCount);
  }
};

const QUICK_BITS = 17, SCORE_BASE = 1920;
const hashQuick = (data, start) => {
  const low = data[start] | (data[start + 1] << 8) | ((data[start + 2] & 15) << 16);
  const high = (data[start + 2] >> 4) | (data[start + 3] << 4) | (data[start + 4] << 12);
  const middle = (MathImul(high, 0x79bd3) + MathImul(low, 0x7bd35)) & 0xfffff;
  return MathFloor((low * 0x79bd3 + middle * 0x100000) / 0x800000) & 0x1ffff;
};
const createQuickHasher = () => ({ buckets: new Uint32Array(1 << QUICK_BITS), lookups: 0, hits: 0 });
const storeQuick = (hasher, data, mask, position) => {
  hasher.buckets[(hashQuick(data, position & mask) + (position & 24)) & 0x1ffff] = position;
};
const stitchQuick = (hasher, length, position, data, mask) => {
  if (length < 7 || position < 3) return;
  for (let back = 3; back > 0; back--) storeQuick(hasher, data, mask, position - back);
};
const getReferenceScore = (length, distance) => SCORE_BASE + 135 * length - 30 * getLog2Floor(distance);
const findStaticWord = (hasher, data, start, maxLength, maxBackward, maxDistance, found) => {
  if (hasher.hits < hasher.lookups >> 7) return;
  const key = hash32(data, start, 14) * 2, length = readTable(STATIC_HASH_LENGTHS, key);
  hasher.lookups++;
  if (length === 0 || length > maxLength) return;
  const id = readTable(STATIC_HASH_WORDS, key), matched = getWordMatchLength(WORD_OFFSETS[length] + length * id, data, start, length);
  if (matched === 0 || matched + 10 <= length) return;
  const distance = maxBackward + 1 + id + CUTOFF_TRANSFORMS[length - matched] * 2 ** WORD_BITS[length];
  if (distance > maxDistance) return;
  const score = getReferenceScore(matched, distance);
  if (score < found.score) return;
  found.length = matched;
  found.lengthDelta = length - matched;
  found.distance = distance;
  found.score = score;
  hasher.hits++;
};
const findLongestMatch = (hasher, data, mask, cache, current, maxLength, maxBackward, maxDistance, initialLength) => {
  const buckets = hasher.buckets, start = current & mask, key = hashQuick(data, start), cached = cache[0];
  const found = { length: initialLength, lengthDelta: 0, distance: 0, score: SCORE_BASE + 100 };
  let longest = initialLength, nextByte = data[start + longest];
  if (cached > 0 && cached <= current && nextByte === data[((current - cached) & mask) + longest]) {
    const length = getMatchLength(data, (current - cached) & mask, data, start, maxLength), score = SCORE_BASE + 15 + 135 * length;
    if (length >= 4 && score > found.score) {
      longest = found.length = length;
      found.distance = cached;
      found.score = score;
      nextByte = data[start + length];
    }
  }
  for (let slot = 0; slot < 32; slot += 8) {
    const previous = buckets[(key + slot) & 0x1ffff], backward = current - previous, previousStart = previous & mask;
    if (nextByte !== data[previousStart + longest] || backward === 0 || backward > maxBackward) continue;
    const length = getMatchLength(data, previousStart, data, start, maxLength), score = getReferenceScore(length, backward);
    if (length < 4 || score <= found.score) continue;
    longest = found.length = length;
    found.distance = backward;
    found.score = score;
    nextByte = data[start + length];
  }
  if (found.score === SCORE_BASE + 100) findStaticWord(hasher, data, start, maxLength, maxBackward, maxDistance, found);
  buckets[(key + (current & 24)) & 0x1ffff] = current;
  return found;
};
const getDistanceCode = (distance, maxDistance, cache) => {
  if (distance <= maxDistance) {
    const offset = distance + 3 - cache[0], secondOffset = distance + 3 - cache[1];
    if (distance === cache[0]) return 0;
    if (distance === cache[1]) return 1;
    if (offset >= 0 && offset < 7) return (0x9750468 >> (4 * offset)) & 15;
    if (secondOffset >= 0 && secondOffset < 7) return (0xfdb1ace >> (4 * secondOffset)) & 15;
    if (distance === cache[2]) return 2;
    if (distance === cache[3]) return 3;
  }
  return distance + SHORT_DISTANCE_CODES - 1;
};
const createQuickReferences = (encoder, byteCount, blockStart, data, mask) => {
  const params = encoder.params, hasher = encoder.hasher, cache = encoder.distanceCache, maxBackward = 2 ** params.windowBits - WINDOW_GAP, maxDistance = params.distance.maxDistance;
  const end = blockStart + byteCount, storeEnd = byteCount >= 8 ? end - 7 : blockStart, spree = 64;
  let position = blockStart, insertLength = encoder.lastInsertLength, sparseStart = position + spree;
  while (position + 8 < end) {
    let maxLength = end - position;
    let found = findLongestMatch(hasher, data, mask, cache, position, maxLength, getSmaller(position, maxBackward), maxDistance, 0);
    if (found.score > SCORE_BASE + 100) {
      for (let delayed = 0; ; ) {
        maxLength--;
        const next = findLongestMatch(hasher, data, mask, cache, position + 1, maxLength, getSmaller(position + 1, maxBackward), maxDistance, getSmaller(found.length - 1, maxLength));
        if (next.score < found.score + 175) break;
        position++;
        insertLength++;
        found = next;
        if (++delayed >= 4 || position + 8 >= end) break;
      }
      sparseStart = position + 2 * found.length + spree;
      const limit = getSmaller(position, maxBackward), distanceCode = getDistanceCode(found.distance, limit, cache);
      if (found.distance <= limit && distanceCode > 0) {
        cache[3] = cache[2];
        cache[2] = cache[1];
        cache[1] = cache[0];
        cache[0] = found.distance;
      }
      encoder.commands[encoder.commandCount++] = createCommand(params.distance, insertLength, found.length, found.lengthDelta, distanceCode);
      encoder.literalCount += insertLength;
      insertLength = 0;
      const rangeEnd = getSmaller(position + found.length, storeEnd);
      const rangeStart = found.distance < found.length >> 2 ? getSmaller(rangeEnd, getLarger(position + 2, position + found.length - found.distance * 4)) : position + 2;
      for (let stored = rangeStart; stored < rangeEnd; stored++) storeQuick(hasher, data, mask, stored);
      position += found.length;
      continue;
    }
    insertLength++;
    position++;
    if (position <= sparseStart) continue;
    const isFar = position > sparseStart + 4 * spree, step = isFar ? 4 : 2, jumpEnd = getSmaller(position + (isFar ? 16 : 8), end - 7);
    for (; position < jumpEnd; position += step) {
      storeQuick(hasher, data, mask, position);
      insertLength += step;
    }
  }
  encoder.lastInsertLength = insertLength + end - position;
};

const createEncoder = () => ({
  params: { mode: 0, quality: 11, windowBits: 22, blockBits: 0, sizeHint: 0, isLiteralContextDisabled: false, isLargeWindow: false, postfixBits: 0, directCodes: 0, distance: undefined },
  isInitialized: false,
  data: undefined,
  dataSize: 0,
  size: 0,
  tailSize: 0,
  inputPosition: 0,
  processedPosition: 0,
  flushedPosition: 0,
  previousByte: 0,
  previousByte2: 0,
  commands: [],
  commandCount: 0,
  literalCount: 0,
  lastInsertLength: 0,
  distanceCache: new Int32Array([4, 11, 15, 16]),
  savedDistanceCache: new Int32Array([4, 11, 15, 16]),
  hasher: undefined,
  storage: new Uint8Array(0),
  lastBytes: 0,
  lastBits: 0,
  tiny: new Uint8Array(20),
  output: undefined,
  outputStart: 0,
  outputLength: 0,
  state: STREAM_PROCESSING,
  metadataLeft: NO_METADATA,
  isLastEmitted: false,
});
const setEncoderParameter = (encoder, key, value) => {
  const params = encoder.params;
  switch (key) {
    case 0:
      params.mode = value;
      return true;
    case 1:
      params.quality = value | 0;
      return true;
    case 2:
      params.windowBits = value | 0;
      return true;
    case 3:
      params.blockBits = value | 0;
      return true;
    case 4:
      params.isLiteralContextDisabled = value === 1;
      return value <= 1;
    case 5:
      params.sizeHint = value;
      return true;
    case 6:
      params.isLargeWindow = value !== 0;
      return true;
    case 7:
      params.postfixBits = value;
      return true;
    case 8:
      params.directCodes = value;
      return true;
    default:
      return false;
  }
};
const clamp = (value, lowest, highest) => getLarger(lowest, getSmaller(value, highest));
const initializeEncoder = (encoder) => {
  if (encoder.isInitialized) return;
  const params = encoder.params;
  params.quality = clamp(params.quality, 0, 11);
  if (params.quality !== 4 && params.quality < 10) unmodeled("Brotli quality " + params.quality);
  params.windowBits = clamp(params.windowBits, 10, params.isLargeWindow ? 30 : 24);
  if (params.windowBits > 24) unmodeled("Brotli window of more than 24 bits");
  params.blockBits = params.blockBits !== 0 ? clamp(params.blockBits, 16, 24) : params.quality < 10 ? 16 : clamp(params.windowBits, 16, 18);
  const isFont = params.mode === MODE_FONT, postfixBits = isFont ? 1 : params.postfixBits, directCodes = isFont ? 12 : params.directCodes;
  const isValid = postfixBits <= 3 && directCodes <= 120 && ((directCodes >> postfixBits) & 15) << postfixBits === directCodes;
  params.distance = isValid ? createDistanceParams(postfixBits, directCodes, params.isLargeWindow) : createDistanceParams(0, 0, params.isLargeWindow);
  encoder.size = 2 ** (1 + getLarger(params.windowBits, params.blockBits));
  encoder.tailSize = 2 ** params.blockBits;
  const bits = params.windowBits;
  if (params.isLargeWindow) {
    encoder.lastBytes = (bits << 8) | 0x11;
    encoder.lastBits = 14;
  } else {
    encoder.lastBytes = bits === 16 ? 0 : bits === 17 ? 1 : bits > 17 ? ((bits - 17) << 1) | 1 : ((bits - 8) << 4) | 1;
    encoder.lastBits = bits === 16 ? 1 : bits > 17 ? 4 : 7;
  }
  encoder.isInitialized = true;
};
const growRingBuffer = (encoder, length) => {
  const data = new Uint8Array(length + 7);
  if (encoder.data !== undefined) TypedArrayPrototypeSet(data, encoder.data);
  encoder.data = data;
  encoder.dataSize = length;
};
const copyToRingBuffer = (encoder, input, start, length) => {
  const position = encoder.inputPosition, masked = position & (encoder.size - 1), total = encoder.size + encoder.tailSize;
  encoder.inputPosition += length;
  if (position === 0 && length < encoder.tailSize) {
    growRingBuffer(encoder, length);
    copyBytes(encoder.data, 0, input, start, length);
    return;
  }
  if (encoder.dataSize < total) {
    growRingBuffer(encoder, total);
    encoder.data[encoder.size] = 241;
  }
  const data = encoder.data;
  if (masked < encoder.tailSize) copyBytes(data, encoder.size + masked, input, start, getSmaller(length, encoder.tailSize - masked));
  copyBytes(data, masked, input, start, masked + length <= encoder.size ? length : getSmaller(length, total - masked));
  if (masked + length > encoder.size) copyBytes(data, 0, input, start + encoder.size - masked, length - (encoder.size - masked));
  if (encoder.inputPosition < encoder.size) TypedArrayPrototypeFill(data, 0, encoder.inputPosition, encoder.inputPosition + 7);
};
const shouldCompress = (data, mask, start, length, literalCount, commandCount) => {
  if (length <= 2) return false;
  if (commandCount >= (length >> 8) + 2 || literalCount <= 0.99 * length) return true;
  const histogram = new Uint32Array(256), threshold = length * 7.92 * (1 / 13), samples = MathFloor((length + 12) / 13);
  for (let index = 0; index < samples; index++) histogram[data[(start + index * 13) & mask]]++;
  return getBitsEntropy(histogram, 256) <= threshold;
};
const smoothHistograms = (histograms, size) => {
  for (let index = 0; index < histograms.length; index++) smoothCounts(histograms[index].counts, size);
};
const writeData = (encoder, writer, length, isLast, contextMode) => {
  const params = encoder.params, data = encoder.data, mask = encoder.size - 1, start = encoder.flushedPosition;
  if (length === 0) {
    writeBits(writer, 2, 3);
    writer.position = (writer.position + 7) & ~7;
    return;
  }
  if (!shouldCompress(data, mask, start, length, encoder.literalCount, encoder.commandCount)) {
    TypedArrayPrototypeSet(encoder.distanceCache, encoder.savedDistanceCache);
    writeUncompressedMetaBlock(writer, isLast, data, start, mask, length);
    return;
  }
  const firstPosition = writer.position;
  const metaBlock = params.quality < 10 ? buildMetaBlockGreedy(data, start, mask, params, encoder.commands, encoder.commandCount) : buildMetaBlock(data, start, mask, params, encoder.previousByte, encoder.previousByte2, encoder.commands, encoder.commandCount, contextMode);
  smoothHistograms(metaBlock.literalHistograms, LITERAL_SYMBOLS);
  smoothHistograms(metaBlock.commandHistograms, COMMAND_SYMBOLS);
  smoothHistograms(metaBlock.distanceHistograms, metaBlock.distance.usedAlphabetSize);
  writeMetaBlock(writer, data, start, length, mask, encoder.previousByte, encoder.previousByte2, isLast, contextMode, encoder.commands, encoder.commandCount, metaBlock);
  if (length + 4 >= writer.position >> 3) return;
  TypedArrayPrototypeSet(encoder.distanceCache, encoder.savedDistanceCache);
  writer.bytes[0] = encoder.lastBytes & 255;
  writer.bytes[1] = encoder.lastBytes >> 8;
  writer.position = firstPosition;
  writeUncompressedMetaBlock(writer, isLast, data, start, mask, length);
};
const extendLastCommand = (encoder, byteCount) => {
  const command = encoder.commands[encoder.commandCount - 1], data = encoder.data, mask = encoder.size - 1, distance = encoder.distanceCache[0];
  const code = restoreDistanceCode(command, encoder.params.distance), copyLength = getCopyLength(command), start = encoder.processedPosition;
  if (code >= SHORT_DISTANCE_CODES && code - SHORT_DISTANCE_CODES + 1 !== distance) return 0;
  let extended = 0;
  if (distance <= getSmaller(start - copyLength, 2 ** encoder.params.windowBits - WINDOW_GAP)) while (extended < byteCount && data[(start + extended) & mask] === data[(start + extended - distance) & mask]) extended++;
  command.copyLength += extended;
  command.prefix = combineLengthCodes(getInsertCode(command.insertLength), getCopyCode(getCopyLength(command) + (command.copyLength >>> 25)), (command.distancePrefix & 0x3ff) === 0);
  return extended;
};
const encodeData = (encoder, isLast, isFlushed) => {
  const params = encoder.params, isQuick = params.quality < 10, mask = encoder.size - 1, blockSize = 2 ** params.blockBits;
  const byteCount = encoder.inputPosition - encoder.processedPosition, start = encoder.processedPosition;
  if (byteCount === 0 && encoder.data === undefined) {
    if (!isLast) return true;
    encoder.lastBytes |= 3 << encoder.lastBits;
    encoder.lastBits += 2;
    encoder.tiny[0] = encoder.lastBytes & 255;
    encoder.tiny[1] = (encoder.lastBytes >> 8) & 255;
    encoder.output = encoder.tiny;
    encoder.outputStart = 0;
    encoder.outputLength = (encoder.lastBits + 7) >> 3;
    return true;
  }
  if (byteCount === 0 && !isLast && !isFlushed) return true;
  if (encoder.isLastEmitted) return false;
  if (isLast) encoder.isLastEmitted = true;
  if (isQuick && params.sizeHint >= 1 << 20) unmodeled("Brotli quality 4 for 1 MiB or more");
  encoder.hasher ??= isQuick ? createQuickHasher() : createTreeHasher(params, start === 0 && isLast, byteCount);
  if (isQuick) stitchQuick(encoder.hasher, byteCount, start, encoder.data, mask);
  else stitchTree(encoder.hasher, byteCount, start, encoder.data, mask);
  const contextMode = isQuick || isMostlyUtf8(encoder.data, encoder.flushedPosition, mask, encoder.inputPosition - encoder.flushedPosition) ? CONTEXT_UTF8 : CONTEXT_SIGNED;
  const extended = encoder.commandCount !== 0 && encoder.lastInsertLength === 0 ? extendLastCommand(encoder, byteCount) : 0;
  const createReferences = isQuick ? createQuickReferences : params.quality === 10 ? createZopfliReferences : createHqZopfliReferences;
  createReferences(encoder, byteCount - extended, start + extended, encoder.data, mask);
  encoder.processedPosition = encoder.inputPosition;
  const length = encoder.inputPosition - encoder.flushedPosition, maxLength = getSmaller(encoder.size, 1 << 24);
  if (!isLast && !isFlushed && length + blockSize <= maxLength && encoder.literalCount < maxLength / 8 && encoder.commandCount < maxLength / 8) return true;
  if (encoder.lastInsertLength > 0) {
    encoder.commands[encoder.commandCount++] = createInsertCommand(encoder.lastInsertLength);
    encoder.literalCount += encoder.lastInsertLength;
    encoder.lastInsertLength = 0;
  }
  if (!isLast && length === 0) return true;
  if (TypedArrayPrototypeGetLength(encoder.storage) < 2 * length + 503) encoder.storage = new Uint8Array(2 * length + 503);
  const writer = { bytes: encoder.storage, position: encoder.lastBits };
  writer.bytes[0] = encoder.lastBytes & 255;
  writer.bytes[1] = encoder.lastBytes >> 8;
  writeData(encoder, writer, length, isLast, contextMode);
  encoder.lastBytes = writer.bytes[writer.position >> 3];
  encoder.lastBits = writer.position & 7;
  encoder.flushedPosition = encoder.inputPosition;
  if (encoder.flushedPosition > 0) encoder.previousByte = encoder.data[(encoder.flushedPosition - 1) & mask];
  if (encoder.flushedPosition > 1) encoder.previousByte2 = encoder.data[(encoder.flushedPosition - 2) & mask];
  encoder.commandCount = 0;
  encoder.literalCount = 0;
  TypedArrayPrototypeSet(encoder.savedDistanceCache, encoder.distanceCache);
  encoder.output = encoder.storage;
  encoder.outputStart = 0;
  encoder.outputLength = writer.position >> 3;
  return true;
};
const addPadding = (encoder) => {
  const seal = encoder.lastBytes | (6 << encoder.lastBits), bits = encoder.lastBits + 6;
  encoder.lastBytes = 0;
  encoder.lastBits = 0;
  if (encoder.output === undefined) {
    encoder.output = encoder.tiny;
    encoder.outputStart = 0;
  }
  const end = encoder.outputStart + encoder.outputLength;
  encoder.output[end] = seal & 255;
  if (bits > 8) encoder.output[end + 1] = (seal >> 8) & 255;
  if (bits > 16) encoder.output[end + 2] = (seal >> 16) & 255;
  encoder.outputLength += (bits + 7) >> 3;
};
const pushOutput = (encoder, stream) => {
  if (encoder.state === STREAM_FLUSH_REQUESTED && encoder.lastBits !== 0) {
    addPadding(encoder);
    return true;
  }
  const length = getSmaller(encoder.outputLength, stream.availOut);
  if (length === 0) return false;
  copyBytes(stream.output, stream.nextOut, encoder.output, encoder.outputStart, length);
  stream.nextOut += length;
  stream.availOut -= length;
  encoder.outputStart += length;
  encoder.outputLength -= length;
  return true;
};
const writeMetadataHeader = (encoder) => {
  const writer = { bytes: encoder.tiny, position: encoder.lastBits }, length = encoder.metadataLeft;
  writer.bytes[0] = encoder.lastBytes & 255;
  writer.bytes[1] = encoder.lastBytes >> 8;
  encoder.lastBytes = 0;
  encoder.lastBits = 0;
  writeBits(writer, 1, 0);
  writeBits(writer, 2, 3);
  writeBits(writer, 1, 0);
  if (length === 0) writeBits(writer, 2, 0);
  else {
    const bytes = length === 1 ? 1 : (getLog2Floor(length - 1) + 8) >> 3;
    writeBits(writer, 2, bytes);
    writeBits(writer, 8 * bytes, length - 1);
  }
  encoder.output = encoder.tiny;
  encoder.outputStart = 0;
  encoder.outputLength = (writer.position + 7) >> 3;
};
const processMetadata = (encoder, stream) => {
  if (stream.availIn > 1 << 24) return false;
  if (encoder.state === STREAM_PROCESSING) {
    encoder.metadataLeft = stream.availIn;
    encoder.state = STREAM_METADATA_HEAD;
  }
  if (encoder.state !== STREAM_METADATA_HEAD && encoder.state !== STREAM_METADATA_BODY) return false;
  while (true) {
    if (pushOutput(encoder, stream)) continue;
    if (encoder.outputLength !== 0) return true;
    if (encoder.inputPosition !== encoder.flushedPosition) {
      if (!encodeData(encoder, false, true)) return false;
    } else if (encoder.state === STREAM_METADATA_HEAD) {
      writeMetadataHeader(encoder);
      encoder.state = STREAM_METADATA_BODY;
    } else if (encoder.metadataLeft === 0) {
      encoder.metadataLeft = NO_METADATA;
      encoder.state = STREAM_PROCESSING;
      return true;
    } else {
      const isDirect = stream.availOut !== 0, length = getSmaller(encoder.metadataLeft, isDirect ? stream.availOut : 16);
      copyBytes(isDirect ? stream.output : encoder.tiny, isDirect ? stream.nextOut : 0, stream.input, stream.nextIn, length);
      stream.nextIn += length;
      stream.availIn -= length;
      encoder.metadataLeft -= length;
      if (isDirect) {
        stream.nextOut += length;
        stream.availOut -= length;
      } else {
        encoder.output = encoder.tiny;
        encoder.outputStart = 0;
        encoder.outputLength = length;
      }
    }
  }
};
const updateSizeHint = (encoder, availIn) => {
  if (encoder.params.sizeHint === 0) encoder.params.sizeHint = getSmaller(encoder.inputPosition - encoder.processedPosition + availIn, 1 << 30);
};
const runBrotliEncoder = (encoder, operation, stream) => {
  initializeEncoder(encoder);
  if (encoder.metadataLeft !== NO_METADATA && (stream.availIn !== encoder.metadataLeft || operation !== OPERATION_METADATA)) return false;
  if (operation === OPERATION_METADATA) {
    updateSizeHint(encoder, 0);
    return processMetadata(encoder, stream);
  }
  if (encoder.state === STREAM_METADATA_HEAD || encoder.state === STREAM_METADATA_BODY) return false;
  if (encoder.state !== STREAM_PROCESSING && stream.availIn !== 0) return false;
  while (true) {
    const blockLeft = getLarger(encoder.tailSize - (encoder.inputPosition - encoder.processedPosition), 0);
    if (blockLeft !== 0 && stream.availIn !== 0) {
      const length = getSmaller(blockLeft, stream.availIn);
      copyToRingBuffer(encoder, stream.input, stream.nextIn, length);
      stream.nextIn += length;
      stream.availIn -= length;
      continue;
    }
    if (pushOutput(encoder, stream)) continue;
    if (encoder.outputLength !== 0 || encoder.state !== STREAM_PROCESSING || (blockLeft !== 0 && operation === OPERATION_PROCESS)) break;
    const isLast = stream.availIn === 0 && operation === OPERATION_FINISH, isFlushed = stream.availIn === 0 && operation === OPERATION_FLUSH;
    updateSizeHint(encoder, stream.availIn);
    if (!encodeData(encoder, isLast, isFlushed)) return false;
    if (isFlushed) encoder.state = STREAM_FLUSH_REQUESTED;
    if (isLast) encoder.state = STREAM_FINISHED;
  }
  if (encoder.state === STREAM_FLUSH_REQUESTED && encoder.outputLength === 0) {
    encoder.state = STREAM_PROCESSING;
    encoder.output = undefined;
  }
  return true;
};

class BrotliEncoderContext {
  mode;
  result = true;
  flush = 0;
  params;
  encoder;
  stream = { input: undefined, nextIn: 0, availIn: 0, output: undefined, nextOut: 0, availOut: 0 };
  constructor(mode) {
    this.mode = mode;
  }
  init(params, dictionary) {
    if (dictionary !== undefined) unmodeled("Brotli compression with a dictionary");
    this.params = TypedArrayPrototypeSlice(params);
    return !this.create();
  }
  create() {
    this.encoder = createEncoder();
    for (let key = 0; key < TypedArrayPrototypeGetLength(this.params); key++) if (this.params[key] !== NO_PARAMETER && !setEncoderParameter(this.encoder, key, this.params[key])) return false;
    return true;
  }
  setParams() {}
  reset() {
    this.create();
  }
  getError() {
    return this.result ? undefined : { message: "Compression failed", code: "ERR_BROTLI_COMPRESSION_FAILED", error: -1 };
  }
  run() {
    this.result = runBrotliEncoder(this.encoder, this.flush, this.stream);
  }
}
class BrotliEncoder extends CompressionStream {
  constructor(mode) {
    super(new BrotliEncoderContext(mode));
  }
  init(params, result, callback, dictionary) {
    super.init(result, callback, [params, copyDictionary(dictionary)]);
  }
}
`;
