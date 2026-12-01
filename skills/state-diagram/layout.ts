const STATE_HEIGHT_PX = 44;
const STATE_CHARACTER_PX = 8;
const STATE_PADDING_PX = 32;
const MOST_STATE_CHARACTERS = 28;
const LABEL_HEIGHT_PX = 16;
const LABEL_CHARACTER_PX = 6.8;
const LABEL_PADDING_PX = 8;
const COLUMN_GAP_PX = 28;
const CELL_GAP_PX = 12;
const ARROW_PX = 5;
const ARROW_HALF_WIDTH_PX = 3.5;
const ORDER_SWEEPS = 4;
const PLACE_SWEEPS = 8;

interface Cell {
  kind: "state" | "label" | "bend";
  width: number;
  height: number;
  y: number;
  above: Cell[];
  below: Cell[];
}

interface Route {
  edge: LayoutEdge;
  direction: "down" | "up" | "side";
  label: Cell;
  labelColumn: number;
  cells: Cell[];
}

export interface LayoutNode {
  id: string;
  label: string;
  isStart: boolean;
}

export interface LayoutEdge {
  fromId: string;
  toId: string;
  label: string;
}

export interface PlacedNode {
  id: string;
  left: number;
  top: number;
  width: number;
}

export interface PlacedEdge {
  fromId: string;
  toId: string;
  line: string;
  isReversed: boolean;
  arrow: string;
  label: string;
  labelLeft: number;
  labelTop: number;
  labelWidth: number;
}

const getMean = (cells: Cell[], fallback: number) =>
  cells.length === 0 ? fallback : cells.reduce((total, cell) => total + cell.y, 0) / cells.length;

const placeRow = (row: Cell[], targets: number[]) => {
  const offsets: number[] = [];
  const blocks: { total: number; count: number }[] = [];
  for (const [index, cell] of row.entries()) {
    offsets.push(
      index === 0
        ? 0
        : offsets[index - 1] + (row[index - 1].height + cell.height) / 2 + CELL_GAP_PX,
    );
    blocks.push({ total: targets[index] - offsets[index], count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const previous = blocks[blocks.length - 2];
      if (previous.total / previous.count <= last.total / last.count) break;
      previous.total += last.total;
      previous.count += last.count;
      blocks.pop();
    }
  }
  let index = 0;
  for (const block of blocks) {
    for (let placed = 0; placed < block.count; placed++, index++) {
      row[index].y = block.total / block.count + offsets[index];
    }
  }
};

const getCurve = (fromX: number, fromY: number, toX: number, toY: number) =>
  `C${(fromX + toX) / 2},${fromY} ${(fromX + toX) / 2},${toY} ${toX},${toY}`;

const getArrow = (tipX: number, tipY: number) =>
  `M${tipX + ARROW_PX},${tipY - ARROW_HALF_WIDTH_PX}V${tipY + ARROW_HALF_WIDTH_PX}L${tipX},${tipY}Z`;

export const getLayout = (nodes: LayoutNode[], links: LayoutEdge[]) => {
  const ids = new Set(nodes.map((node) => node.id));
  const edges = links.filter((edge) => ids.has(edge.fromId) && ids.has(edge.toId));
  const targets = Map.groupBy(edges, (edge) => edge.fromId);
  const queue = nodes.filter((node) => node.isStart).map((node) => node.id);
  const ranks = new Map(queue.map((id) => [id, 0]));
  for (let index = 0; index < queue.length; index++) {
    for (const edge of targets.get(queue[index]) ?? []) {
      if (ranks.has(edge.toId)) continue;
      ranks.set(edge.toId, (ranks.get(queue[index]) ?? 0) + 1);
      queue.push(edge.toId);
    }
  }
  const getRank = (id: string) => ranks.get(id) ?? 0;
  const rowCount = 2 * Math.max(0, ...ranks.values()) + 2;
  const rows = Array.from({ length: rowCount }, (): Cell[] => []);
  const stateCells = new Map(
    nodes.map((node) => {
      const cell: Cell = {
        kind: "state",
        width:
          Math.min(node.label.length, MOST_STATE_CHARACTERS) * STATE_CHARACTER_PX +
          STATE_PADDING_PX,
        height: STATE_HEIGHT_PX,
        y: 0,
        above: [],
        below: [],
      };
      rows[2 * getRank(node.id)].push(cell);
      return [node.id, cell];
    }),
  );
  const routes = edges.flatMap((edge): Route[] => {
    const source = stateCells.get(edge.fromId);
    const target = stateCells.get(edge.toId);
    if (source === undefined || target === undefined) return [];
    const label: Cell = {
      kind: "label",
      width: edge.label.length * LABEL_CHARACTER_PX + LABEL_PADDING_PX,
      height: LABEL_HEIGHT_PX,
      y: 0,
      above: [],
      below: [],
    };
    const fromRank = getRank(edge.fromId);
    const toRank = getRank(edge.toId);
    if (fromRank === toRank) {
      label.above = [source, target];
      source.below.push(label);
      target.below.push(label);
      rows[2 * fromRank + 1].push(label);
      return [{ edge, direction: "side", label, labelColumn: 2 * fromRank + 1, cells: [label] }];
    }
    const upperRank = Math.min(fromRank, toRank);
    const lowerRank = Math.max(fromRank, toRank);
    const labelColumn = upperRank + lowerRank - ((upperRank + lowerRank + 1) % 2);
    const cells = Array.from({ length: 2 * (lowerRank - upperRank) - 1 }, (_cell, index) => {
      const row = 2 * upperRank + 1 + index;
      const cell: Cell =
        row === labelColumn
          ? label
          : { kind: "bend", width: 0, height: 0, y: 0, above: [], below: [] };
      rows[row].push(cell);
      return cell;
    });
    const chain = [
      fromRank < toRank ? source : target,
      ...cells,
      fromRank < toRank ? target : source,
    ];
    for (const [index, cell] of chain.entries()) {
      if (index > 0) cell.above.push(chain[index - 1]);
      if (index < chain.length - 1) cell.below.push(chain[index + 1]);
    }
    return [{ edge, direction: fromRank < toRank ? "down" : "up", label, labelColumn, cells }];
  });

  const orderRow = (row: Cell[], getNeighbors: (cell: Cell) => Cell[]) => {
    for (const [index, cell] of row.entries()) cell.y = index;
    const means = new Map(row.map((cell) => [cell, getMean(getNeighbors(cell), cell.y)]));
    row.sort((first, second) => (means.get(first) ?? 0) - (means.get(second) ?? 0));
    for (const [index, cell] of row.entries()) cell.y = index;
  };
  for (const row of rows) orderRow(row, () => []);
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    for (const row of rows) orderRow(row, (cell) => cell.above);
    for (const row of rows.toReversed()) orderRow(row, (cell) => cell.below);
  }

  for (const row of rows)
    placeRow(
      row,
      row.map(() => 0),
    );
  for (let sweep = 0; sweep < PLACE_SWEEPS; sweep++) {
    for (const row of rows) {
      placeRow(
        row,
        row.map((cell) => getMean(cell.above, cell.y)),
      );
    }
    for (const row of rows.toReversed()) {
      placeRow(
        row,
        row.map((cell) => getMean(cell.below, cell.y)),
      );
    }
  }
  for (const row of rows) {
    placeRow(
      row,
      row.map((cell) => getMean([...cell.above, ...cell.below], cell.y)),
    );
  }
  const cells = rows.flat();
  const top = Math.min(...cells.map((cell) => cell.y - cell.height / 2));
  for (const cell of cells) cell.y -= top;

  const lefts: number[] = [];
  for (const index of rows.keys()) {
    lefts.push(
      index === 0
        ? 0
        : lefts[index - 1] +
            Math.max(0, ...rows[index - 1].map((cell) => cell.width)) +
            COLUMN_GAP_PX,
    );
  }
  const getRight = (column: number) => lefts[column + 1] - COLUMN_GAP_PX;

  return {
    width: getRight(rowCount - 2),
    height: Math.max(0, ...cells.map((cell) => cell.y + cell.height / 2)),
    nodes: nodes.map((node): PlacedNode => {
      const cell = stateCells.get(node.id);
      return {
        id: node.id,
        left: lefts[2 * getRank(node.id)],
        top: (cell?.y ?? 0) - STATE_HEIGHT_PX / 2,
        width: cell?.width ?? 0,
      };
    }),
    edges: routes.map((route): PlacedEdge => {
      const column = 2 * Math.min(getRank(route.edge.fromId), getRank(route.edge.toId));
      const label = {
        fromId: route.edge.fromId,
        toId: route.edge.toId,
        isReversed: route.direction === "up",
        label: route.edge.label,
        labelLeft: (lefts[route.labelColumn] + getRight(route.labelColumn) - route.label.width) / 2,
        labelTop: route.label.y - LABEL_HEIGHT_PX / 2,
        labelWidth: route.label.width,
      };
      if (route.direction === "side") {
        const [source, target] = route.label.above;
        const middle = (lefts[column + 1] + getRight(column + 1)) / 2;
        const targetX = lefts[column] + target.width;
        return {
          ...label,
          line: `M${lefts[column] + source.width},${source.y}${getCurve(lefts[column] + source.width, source.y, middle, route.label.y)}${getCurve(middle, route.label.y, targetX + ARROW_PX, target.y)}`,
          arrow: getArrow(targetX, target.y),
        };
      }
      const upper = route.cells[0].above[0];
      const lower = route.cells[route.cells.length - 1].below[0];
      const upperX = lefts[column] + upper.width + (route.direction === "up" ? ARROW_PX : 0);
      const lowerX =
        lefts[column + route.cells.length + 1] - (route.direction === "down" ? ARROW_PX : 0);
      let line = `M${upperX},${upper.y}`;
      let fromX = upperX;
      let fromY = upper.y;
      for (const [index, cell] of route.cells.entries()) {
        line += `${getCurve(fromX, fromY, lefts[column + 1 + index], cell.y)}H${getRight(column + 1 + index)}`;
        fromX = getRight(column + 1 + index);
        fromY = cell.y;
      }
      return {
        ...label,
        line: `${line}${getCurve(fromX, fromY, lowerX, lower.y)}`,
        arrow:
          route.direction === "down"
            ? `M${lowerX},${lower.y - ARROW_HALF_WIDTH_PX}V${lower.y + ARROW_HALF_WIDTH_PX}L${lowerX + ARROW_PX},${lower.y}Z`
            : getArrow(upperX - ARROW_PX, upper.y),
      };
    }),
  };
};
