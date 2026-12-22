import { UMAP } from "umap-js";
import { createJavaRandom } from "../../tla-ts/src/tlc/random";
import type { BugListing } from "../src/lib/site-data";

export type BugPoint = [x: number, y: number, z: number, nearest: number];

const NEIGHBORS = 15;

export const getBugPoints = (bugs: Pick<BugListing, "title" | "summary">[]): BugPoint[] => {
  const frequencies = new Map<string, number>();
  const documents = bugs.map((bug) => {
    const counts = new Map<string, number>();
    const text = `${bug.title} ${bug.summary}`.toLowerCase();
    for (const term of text.match(/[a-z][a-z0-9]+/g) ?? [])
      counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const term of counts.keys()) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    return counts;
  });
  for (const document of documents) {
    for (const [term, count] of document) {
      const weight = (1 + Math.log(count)) * Math.log(bugs.length / (frequencies.get(term) ?? 1));
      document.set(term, weight);
    }
    const length = Math.hypot(...document.values());
    for (const [term, weight] of document) document.set(term, weight / length);
  }

  const distances = documents.map((document, index) =>
    documents.map((other, position) => {
      if (position === index) return 0;
      let similarity = 0;
      for (const [term, weight] of document) similarity += weight * (other.get(term) ?? 0);
      return 1 - similarity;
    }),
  );
  const neighbors = distances.map((row, index) => [
    index,
    ...row
      .map((_distance, position) => position)
      .filter((position) => position !== index)
      .sort((left, right) => row[left] - row[right])
      .slice(0, NEIGHBORS - 1),
  ]);
  const projection = new UMAP({
    nComponents: 3,
    nEpochs: 120,
    nNeighbors: NEIGHBORS,
    minDist: 0.3,
    random: createJavaRandom(42n).nextDouble,
  });
  projection.setPrecomputedKNN(
    neighbors,
    neighbors.map((row, index) => row.map((position) => distances[index][position])),
  );
  const positions = projection.fit(distances);
  const center = [0, 1, 2].map(
    (axis) => positions.reduce((sum, point) => sum + point[axis], 0) / positions.length,
  );
  return positions.map((point, index) => [
    Math.round((point[0] - center[0]) * 100),
    Math.round((point[1] - center[1]) * 100),
    Math.round((point[2] - center[2]) * 100),
    neighbors[index][1],
  ]);
};
