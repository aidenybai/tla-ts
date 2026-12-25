export interface CanvasEdges {
  readonly tops: Float64Array;
  readonly bottoms: Float64Array;
  readonly places: Float64Array;
  readonly runs: Float64Array;
  readonly ways: Int8Array;
}

export interface CanvasBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const LINES = [0.125, 0.375, 0.625, 0.875];

const insertCrossing = (places: number[], ways: number[], place: number, way: number) => {
  let index = places.length;
  if (index > 0 && place < places[index - 1]) {
    index = 0;
    while (!(place < places[index])) index++;
  }
  places.splice(index, 0, place);
  ways.splice(index, 0, way);
};

export const coverShape = (
  edges: CanvasEdges,
  isEvenOdd: boolean,
  shape: CanvasBox,
  box: CanvasBox,
): Int32Array => {
  const cover = new Int32Array(box.width * box.height);
  const shares = new Float64Array(box.width);
  const right = box.left + box.width;
  const isInside = (count: number) => (isEvenOdd ? count % 2 !== 0 : count !== 0);
  const addSpan = (from: number, until: number) => {
    const last = Math.min(Math.ceil(until), right);
    for (let pixel = Math.max(Math.floor(from), box.left); pixel < last; pixel++) {
      const near = Math.max(pixel, from);
      const far = Math.min(pixel + 1, until);
      if (near < far) shares[pixel - box.left] += far - near;
    }
  };
  const lastRow = Math.min(shape.top + shape.height, box.top + box.height);
  for (let row = Math.max(shape.top, box.top); row < lastRow; row++) {
    const start = (row - box.top) * box.width;
    for (let line = 0; line < LINES.length; line++) {
      const height = row + LINES[line];
      const places: number[] = [];
      const ways: number[] = [];
      for (let edge = 0; edge < edges.ways.length; edge++) {
        if (height < edges.tops[edge] || !(height < edges.bottoms[edge])) continue;
        const place = edges.places[edge] + edges.runs[edge] * (height - edges.tops[edge]);
        insertCrossing(places, ways, place, edges.ways[edge]);
      }
      if (places.length === 0) continue;
      shares.fill(0);
      let count = 0;
      let from = 0;
      for (let index = 0; index < places.length; index++) {
        const next = count + ways[index];
        if (!isInside(count)) from = places[index];
        else if (!isInside(next)) addSpan(from, places[index]);
        count = next;
      }
      for (let index = 0; index < box.width; index++) {
        cover[start + index] += Math.round(shares[index] * 64);
      }
    }
  }
  return cover;
};
