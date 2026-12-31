import { COLORS, getArrow, getBox, getSvg, getText, WIDTH, type Figure } from "#figures/style";

const ARCHITECTURE_HEIGHT = 221;
const HEAP_HEIGHT = 128;
const HEAP_WIDTH = 176;

interface Part {
  posX: number;
  posY: number;
  width: number;
  title: string;
  detail: string;
  isCode?: boolean;
}

const getPart = (part: Part) => [
  getBox(part.posX, part.posY, part.width, 42),
  getText(part.posX + part.width / 2, part.posY + 18, part.title, {
    style: part.isCode ? "mono" : "strong",
    anchor: "middle",
  }),
  getText(part.posX + part.width / 2, part.posY + 33, part.detail, {
    style: "muted",
    anchor: "middle",
  }),
];

const getLane = (posY: number, command: string) => [
  getBox(188, posY, WIDTH - 189, 76, { radius: 10, fill: "#fafafa" }),
  getText(200, posY + 17, command, { style: "mono muted" }),
];

export const architecture: Figure = {
  height: ARCHITECTURE_HEIGHT,
  html: getSvg(ARCHITECTURE_HEIGHT, [
    ...getLane(27, "npx tla"),
    ...getLane(111, "npx tla tlapm"),
    ...getPart({ posX: 1, posY: 86, width: 76, title: "Module", detail: "TypeScript" }),
    ...getPart({ posX: 97, posY: 86, width: 70, title: "Front end", detail: "to TLA+" }),
    getArrow("M79 107H88", 94, 107),
    getArrow("M169 107H172Q178 107 178 101V78Q178 72 184 72H191", 197, 72),
    getArrow("M169 107H172Q178 107 178 113V150Q178 156 184 156H191", 197, 156),
    ...getPart({
      posX: 200,
      posY: 51,
      width: 112,
      title: "ProgramCode.tla",
      detail: "and JS.tla",
      isCode: true,
    }),
    ...getPart({ posX: 200, posY: 135, width: 112, title: "Theorem module", detail: "TLA+" }),
    ...getPart({ posX: 340, posY: 51, width: 122, title: "Model checker", detail: "port of TLC" }),
    ...getPart({
      posX: 340,
      posY: 135,
      width: 122,
      title: "Proof manager",
      detail: "port of tlapm",
    }),
    ...getPart({
      posX: 490,
      posY: 51,
      width: 119,
      title: "Pass, or a trace",
      detail: "within bounds",
    }),
    ...getPart({ posX: 490, posY: 135, width: 119, title: "Obligations", detail: "proved or not" }),
    ...[72, 156].flatMap((posY) => [
      getArrow(`M314 ${posY}H331`, 337, posY),
      getArrow(`M464 ${posY}H481`, 487, posY),
    ]),
    getBox(340, 1, 122, 20, { isDashed: true, stroke: COLORS.line }),
    getText(401, 15, "Step engine", { anchor: "middle" }),
    getArrow("M401 23V42", 401, 48, 90),
    getText(468, 15, "native JS.tla operators", { style: "muted" }),
    getBox(322, 199, 158, 20, { isDashed: true, stroke: COLORS.line }),
    getText(401, 213, "Z3, Zenon, Isabelle, LS4", { anchor: "middle" }),
    getArrow("M401 186V190", 401, 179, -90),
    getArrow("M401 186V190", 401, 197, 90),
    getText(490, 213, "installed separately", { style: "muted" }),
  ]),
};

interface Cell {
  address: number;
  value: number;
  next?: number;
  isGarbage?: boolean;
}

const getHeap = (posX: number, title: string, list: number, cells: Cell[]) => [
  getText(posX, 14, title, { style: "strong" }),
  getText(posX + HEAP_WIDTH - 2, 14, `list = #${list}`, { style: "mono", anchor: "end" }),
  getBox(posX, 23, HEAP_WIDTH, 25 + cells.length * 25, { radius: 8 }),
  `<path d="M${posX + 0.5} 47V31q0 -7.5 7.5 -7.5h${HEAP_WIDTH - 16}q7.5 0 7.5 7.5V47z" fill="${COLORS.fill}"/>`,
  getText(posX + 10, 39, "address", { style: "muted" }),
  getText(posX + 92, 39, "value", { style: "muted" }),
  getText(posX + 136, 39, "next", { style: "muted" }),
  ...cells.flatMap((cell, index) => {
    const posY = 48 + index * 25;
    const color = cell.isGarbage ? "#a3a3a3" : COLORS.ink;
    return [
      `<path d="M${posX} ${posY - 0.5}h${HEAP_WIDTH}" stroke="${COLORS.border}"/>`,
      cell.isGarbage
        ? ""
        : `<circle cx="${posX + 42}" cy="${posY + 12.5}" r="4" fill="${cell.value === 1 ? COLORS.blue : "white"}" stroke="${COLORS.blue}" stroke-width="1.5"/>`,
      getText(posX + 10, posY + 16.5, `#${cell.address}`, { style: "mono", fill: color }),
      getText(posX + 92, posY + 16.5, `${cell.value}`, { style: "mono", fill: color }),
      getText(posX + 136, posY + 16.5, cell.next === undefined ? "–" : `#${cell.next}`, {
        style: "mono",
        fill: color,
      }),
    ];
  }),
];

export const heap: Figure = {
  height: HEAP_HEIGHT,
  html: getSvg(HEAP_HEIGHT, [
    ...getHeap(0, "One order", 3, [
      { address: 3, value: 1, next: 5 },
      { address: 4, value: 9, isGarbage: true },
      { address: 5, value: 2 },
    ]),
    ...getHeap(186, "Another order", 7, [
      { address: 6, value: 2 },
      { address: 7, value: 1, next: 6 },
    ]),
    getArrow("M368 73H436", 444, 73),
    getText(404, 64, "visit and", { style: "muted", anchor: "middle" }),
    getText(404, 90, "renumber", { style: "muted", anchor: "middle" }),
    ...getHeap(444, "Canonical form", 1, [
      { address: 1, value: 1, next: 2 },
      { address: 2, value: 2 },
    ]),
  ]),
};
