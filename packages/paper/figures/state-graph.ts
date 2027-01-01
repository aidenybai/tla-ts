import {
  COLORS,
  getArrow,
  getBox,
  getHandArrow,
  getSvg,
  getText,
  WIDTH,
  type Figure,
} from "#figures/style";

const HEIGHT = 248;
const CARD_WIDTH = 110;
const CARD_HEIGHT = 84;
const CHIP_WIDTH = 24;
const CHIP_HEIGHT = 11;
const TRACE = [
  { id: 0, draft: 0, saved: 0, isDirty: false, open: "none", call: "" },
  { id: 3, draft: 0, saved: 0, isDirty: false, open: "put", call: "save()" },
  { id: 6, draft: 1, saved: 0, isDirty: true, open: "put", call: "edit(1)" },
  { id: 19, draft: 1, saved: 0, isDirty: false, open: "none", call: "put done" },
];
const CHIPS = [
  { id: 1, depth: 1, posY: 138, isDirty: true },
  { id: 2, depth: 1, posY: 204, isDirty: true },
  { id: 7, depth: 2, posY: 92, isDirty: true },
  { id: 8, depth: 2, posY: 107, isDirty: false },
  { id: 9, depth: 2, posY: 122, isDirty: false },
  { id: 4, depth: 2, posY: 143, isDirty: true },
  { id: 5, depth: 2, posY: 204, isDirty: true },
  { id: 18, depth: 3, posY: 92, isDirty: true },
  { id: 10, depth: 3, posY: 121, isDirty: true },
  { id: 11, depth: 3, posY: 136, isDirty: true },
  { id: 12, depth: 3, posY: 151, isDirty: true },
  { id: 13, depth: 3, posY: 166, isDirty: false },
  { id: 14, depth: 3, posY: 183, isDirty: true },
  { id: 15, depth: 3, posY: 198, isDirty: true },
  { id: 16, depth: 3, posY: 213, isDirty: true },
  { id: 17, depth: 3, posY: 228, isDirty: false },
];
const LINKS = [
  [0, 1],
  [0, 2],
  [1, 4],
  [2, 5],
  [3, 7],
  [3, 8],
  [3, 9],
  [4, 10],
  [4, 11],
  [4, 12],
  [4, 13],
  [5, 14],
  [5, 15],
  [5, 16],
  [5, 17],
  [6, 18],
];

const getCardX = (depth: number) => 1 + (depth * (WIDTH - 2 - CARD_WIDTH)) / (TRACE.length - 1);
const getChipX = (depth: number) => getCardX(depth) + (depth === 3 ? 4 : 39);

const getStart = (id: number) => {
  const depth = TRACE.findIndex((state) => state.id === id);
  if (depth >= 0) return { posX: getCardX(depth) + CARD_WIDTH - 8, posY: CARD_HEIGHT + 2 };
  const chip = CHIPS.find((state) => state.id === id);
  if (chip === undefined) throw new Error(`No state ${id}`);
  return { posX: getChipX(chip.depth) + CHIP_WIDTH, posY: chip.posY };
};

const cards = TRACE.flatMap((state, depth) => {
  const posX = getCardX(depth);
  const isFailing = depth === TRACE.length - 1;
  const rows = [
    ["draft", state.draft],
    ["saved", state.saved],
    ["isDirty", state.isDirty],
    ["open", state.open],
  ];
  return [
    getBox(
      posX,
      1,
      CARD_WIDTH,
      CARD_HEIGHT,
      isFailing ? { fill: COLORS.redFill, stroke: COLORS.red } : {},
    ),
    ...rows.flatMap((row, index) => [
      getText(posX + 6, 18 + index * 17, `${row[0]}`, { style: "mono muted" }),
      getText(posX + CARD_WIDTH - 6, 18 + index * 17, `${row[1]}`, {
        style: "mono",
        anchor: "end",
        fill: isFailing ? COLORS.red : undefined,
      }),
    ]),
    ...(depth === 0
      ? []
      : [
          getArrow(
            `M${getCardX(depth - 1) + CARD_WIDTH + 3} 37H${posX - 8}`,
            posX - 2,
            37,
            0,
            COLORS.red,
          ),
          getText((getCardX(depth - 1) + CARD_WIDTH + posX) / 2, 30, state.call, {
            anchor: "middle",
            fill: COLORS.red,
          }),
        ]),
  ];
});

const links = LINKS.map((link) => {
  const start = getStart(link[0]);
  const chip = CHIPS.find((state) => state.id === link[1]);
  if (chip === undefined) throw new Error(`No state ${link[1]}`);
  const endX = getChipX(chip.depth) - 2;
  const isFromCard = TRACE.some((state) => state.id === link[0]);
  const bend = (endX - start.posX) / 2;
  return getArrow(
    isFromCard
      ? `M${start.posX} ${start.posY}C${start.posX} ${chip.posY} ${start.posX + 6} ${chip.posY} ${endX - 6} ${chip.posY}`
      : `M${start.posX + 2} ${start.posY}C${start.posX + bend} ${start.posY} ${endX - bend} ${chip.posY} ${endX - 6} ${chip.posY}`,
    endX,
    chip.posY,
  );
});

const getChip = (posX: number, posY: number, options: { isDirty: boolean }) =>
  getBox(posX, posY - CHIP_HEIGHT / 2, CHIP_WIDTH, CHIP_HEIGHT, {
    radius: 4,
    fill: options.isDirty ? "#cfcfcf" : "white",
    stroke: COLORS.line,
  });

const editsX = getChipX(1) + CHIP_WIDTH / 2;
const secondDraftX = getChipX(2) + CHIP_WIDTH / 2;

export const stateGraph: Figure = {
  height: HEIGHT,
  html: getSvg(HEIGHT, [
    ...links,
    getArrow(`M${editsX - 5} 145V191`, editsX - 5, 197, 90),
    getArrow(`M${editsX + 5} 197V151`, editsX + 5, 145, -90),
    getArrow(`M${secondDraftX} 76V79`, secondDraftX, 85, 90),
    ...cards,
    ...CHIPS.map((chip) => getChip(getChipX(chip.depth), chip.posY, { isDirty: chip.isDirty })),
    getChip(1, 206, { isDirty: false }),
    getText(32, 210, "not dirty", { style: "muted" }),
    getChip(1, 224, { isDirty: true }),
    getText(32, 228, "dirty", { style: "muted" }),
    getText(556, 117, "the edit", { style: "hand" }),
    getText(560, 132, "is lost", { style: "hand" }),
    getHandArrow("M585 102C 590 96, 591 90, 589 80M583 86L589 79L595 85"),
  ]),
};
