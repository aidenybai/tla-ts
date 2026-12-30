import { join } from "node:path";

export interface Figure {
  height: number;
  html: string;
}

export const WIDTH = 620;

export const COLORS = {
  ink: "#1f1f1f",
  prose: "#383838",
  muted: "#636363",
  line: "#b8b8b8",
  border: "#dadada",
  fill: "#f2f2f2",
  red: "#e7000b",
  redFill: "#fbdfe0",
  green: "#22863a",
  blue: "#005cc5",
  purple: "#6f42c1",
};

const WEBSITE = join(import.meta.dirname, "../../website");
const FONTS = [
  { family: "Inter", weight: 400, file: "node_modules/inter-ui/web/Inter-Regular.woff2" },
  { family: "Inter", weight: 500, file: "node_modules/inter-ui/web/Inter-Medium.woff2" },
  { family: "OpenMono", weight: 400, file: "fonts/open-mono/OpenMono-Regular.woff2" },
  {
    family: "Caveat",
    weight: 600,
    file: "node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2",
  },
];

export const getStyle = () => `
${FONTS.map(
  (font) =>
    `@font-face { font-family: "${font.family}"; font-weight: ${font.weight}; src: url("file://${join(WEBSITE, font.file)}"); }`,
).join("\n")}
* { box-sizing: border-box; margin: 0; }
body { width: ${WIDTH}px; font: 13.5px/18px Inter; color: ${COLORS.ink}; }
section { position: relative; overflow: hidden; break-after: page; }
section:last-child { break-after: auto; }
svg { position: absolute; inset: 0; overflow: visible; }
svg text { font: 13.5px Inter; fill: ${COLORS.ink}; }
svg text.muted { fill: ${COLORS.muted}; }
svg text.mono { font-family: OpenMono; font-size: 12.6px; font-feature-settings: "calt" 0; }
svg text.strong { font-weight: 500; }
svg text.title { font-size: 16.5px; font-weight: 500; }
svg text.hand { font: 600 19px Caveat; fill: ${COLORS.muted}; }
.card { position: absolute; border: 1px solid ${COLORS.border}; border-radius: 10px; background: white; box-shadow: 0 1.5px 0 #0000000d; overflow: hidden; }
.bar { height: 31px; padding: 4px 6px; border-bottom: 1px solid ${COLORS.border}; }
.tab { display: inline-block; padding: 0 9px; border: 1px solid ${COLORS.border}; border-radius: 10px; font-size: 12.6px; line-height: 20px; box-shadow: 0 1px 0 #0000000d; }
pre { padding: 6px 11px; font: 13px/17px OpenMono; font-feature-settings: "calt" 0; }
.keyword { color: ${COLORS.purple}; } .number { color: ${COLORS.blue}; } .string { color: ${COLORS.green}; }
`;

const TOKENS =
  /("[^"]*")|\b(import|from(?= ")|let|export|const|async|await|return|if)\b|\b(\d+|true|false)\b|(\w+)(?=\()/g;

const getHighlighted = (code: string) =>
  code
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replace(TOKENS, (text, string, keyword, number) =>
      string
        ? `<span class="string">${text}</span>`
        : number
          ? `<span class="number">${text}</span>`
          : `<span class="keyword">${text}</span>`,
    );

interface CodeCard {
  left: number;
  top?: number;
  width: number;
  height: number;
  name: string;
  code: string;
}

export const getCodeCard = (card: CodeCard) =>
  `<div class="card" style="left: ${card.left}px; top: ${card.top ?? 1}px; width: ${card.width}px; height: ${card.height}px">
<div class="bar"><span class="tab">${card.name}</span></div><pre>${getHighlighted(card.code)}</pre></div>`;

interface TextOptions {
  style?: string;
  anchor?: "start" | "middle" | "end";
  fill?: string;
}

export const getText = (posX: number, posY: number, text: string, options: TextOptions = {}) =>
  `<text x="${posX}" y="${posY}" class="${options.style ?? ""}" text-anchor="${options.anchor ?? "start"}"${
    options.fill ? ` style="fill: ${options.fill}"` : ""
  }>${text}</text>`;

interface BoxOptions {
  fill?: string;
  stroke?: string;
  radius?: number;
  isDashed?: boolean;
}

export const getBox = (
  posX: number,
  posY: number,
  width: number,
  height: number,
  options: BoxOptions = {},
) =>
  `<rect x="${posX}" y="${posY}" width="${width}" height="${height}" rx="${options.radius ?? 7}" fill="${
    options.fill ?? "white"
  }" stroke="${options.stroke ?? COLORS.border}"${options.isDashed ? ' stroke-dasharray="4 3"' : ""}/>`;

export const getArrow = (
  path: string,
  posX: number,
  posY: number,
  angle = 0,
  color = COLORS.line,
) =>
  `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/>
<path d="M0 0l-7 -4v8z" fill="${color}" transform="translate(${posX} ${posY}) rotate(${angle})"/>`;

export const getHandArrow = (path: string) =>
  `<path d="${path}" fill="none" stroke="${COLORS.muted}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;

export const getSvg = (height: number, parts: string[]) =>
  `<svg width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">${parts.join("")}</svg>`;
