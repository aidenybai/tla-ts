import { COLORS, getBox, getHandArrow, getSvg, getText, WIDTH, type Figure } from "#figures/style";

interface Segment {
  from: number;
  to: number;
  text: string;
  kind: "open" | "old" | "new" | "wrong";
}

interface Row {
  name: string;
  isCode?: boolean;
  segments: Segment[];
}

const LEFT = 92;
const TOP = 24;
const ROW_HEIGHT = 25;
const BAR_HEIGHT = 19;
const KINDS = {
  open: { fill: COLORS.ink, stroke: COLORS.ink, text: "white" },
  old: { fill: COLORS.fill, stroke: COLORS.fill, text: COLORS.muted },
  new: { fill: "white", stroke: COLORS.line, text: COLORS.ink },
  wrong: { fill: COLORS.redFill, stroke: COLORS.red, text: COLORS.red },
};

const getTimeline = (events: string[], rows: Row[]) => {
  const width = (WIDTH - 1 - LEFT) / (events.length + 1);
  const bottom = TOP + rows.length * ROW_HEIGHT;
  return [
    ...events.flatMap((name, index) => {
      const posX = LEFT + (index + 1) * width;
      return [
        `<path d="M${posX} ${TOP - 6}V${bottom}" stroke="${COLORS.border}" stroke-dasharray="3 3"/>`,
        getText(posX, 12, name, { style: "mono", anchor: "middle" }),
      ];
    }),
    ...rows.flatMap((row, index) => {
      const posY = TOP + index * ROW_HEIGHT;
      return [
        getText(1, posY + 14, row.name, { style: row.isCode ? "mono" : "" }),
        ...row.segments.flatMap((segment) => {
          const kind = KINDS[segment.kind];
          const posX = LEFT + segment.from * width + 2;
          const barWidth = (segment.to - segment.from) * width - 4;
          return [
            getBox(posX, posY + 0.5, barWidth, BAR_HEIGHT, {
              fill: kind.fill,
              stroke: kind.stroke,
              radius: 5,
            }),
            getText(posX + barWidth / 2, posY + 14, segment.text, {
              style: "mono",
              anchor: "middle",
              fill: kind.text,
            }),
          ];
        }),
      ];
    }),
  ];
};

export const orders: Figure = {
  height: 142,
  html: getSvg(142, [
    ...getTimeline(
      ["save()", "edit(1)", "save()", "put(1) done", "put(0) done"],
      [
        {
          name: "First save",
          segments: [{ from: 1, to: 5, text: "put(0) is open", kind: "open" }],
        },
        { name: "Second save", segments: [{ from: 3, to: 4, text: "put(1)", kind: "open" }] },
        {
          name: "draft",
          isCode: true,
          segments: [
            { from: 0, to: 2, text: "0", kind: "old" },
            { from: 2, to: 6, text: "1", kind: "new" },
          ],
        },
        {
          name: "saved",
          isCode: true,
          segments: [
            { from: 0, to: 4, text: "0", kind: "old" },
            { from: 4, to: 5, text: "1", kind: "new" },
            { from: 5, to: 6, text: "0", kind: "wrong" },
          ],
        },
      ],
    ),
    getText(395, 137, "the older save finishes last", { style: "hand" }),
    getHandArrow("M567 134C 576 133, 580 129, 580 122M574 127L580 120L586 127"),
  ]),
};

export const solid: Figure = {
  height: 142,
  html: getSvg(142, [
    ...getTimeline(
      ["settle(0, true)", "set(1)"],
      [
        {
          name: "pr",
          isCode: true,
          segments: [
            { from: 0, to: 1, text: "first fetch", kind: "open" },
            { from: 1, to: 2, text: "null", kind: "old" },
            { from: 2, to: 3, text: "second fetch", kind: "open" },
          ],
        },
        {
          name: "Last error",
          segments: [
            { from: 0, to: 1, text: "none", kind: "old" },
            { from: 1, to: 3, text: "offline", kind: "new" },
          ],
        },
        {
          name: "Direct read",
          segments: [
            { from: 0, to: 1, text: "no value", kind: "old" },
            { from: 1, to: 2, text: "error", kind: "new" },
            { from: 2, to: 3, text: "no value", kind: "old" },
          ],
        },
        {
          name: "Memo",
          segments: [
            { from: 0, to: 1, text: "no value", kind: "old" },
            { from: 1, to: 2, text: "error", kind: "new" },
            { from: 2, to: 3, text: "error", kind: "wrong" },
          ],
        },
      ],
    ),
    getText(376, 137, "the memo is out of date", { style: "hand" }),
    getHandArrow("M530 134C 539 133, 543 129, 543 122M537 127L543 120L549 127"),
  ]),
};
