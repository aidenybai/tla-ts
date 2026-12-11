import { addHyphenation, addKerning, prepare } from "fast-justify";
import { hyphenate } from "fast-justify/english";
import { compileStatic, getStaticSpacing } from "fast-justify/static";
import { UnsupportedProseError } from "./errors";
import { type FontName, measureText } from "./measure-text";

const MIN_WIDTH = 240;
const MAX_WIDTH = 596;
const CODE_EDGES = 10;
const TOKEN = /<(\/?)([a-z]+)[^>]*>|([^<]+)/g;
const ENTITY = /&(amp|lt|gt|quot|#x27);/g;
const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["#x27", "'"],
]);
const FONT_NAMES = new Map<string, FontName | undefined>([
  ["a", undefined],
  ["em", "italic"],
  ["strong", "bold"],
  ["code", "code"],
]);

interface ProseRun {
  text: string;
  source: string;
  style: FontName;
  open: string;
  close: string;
  end: number;
}

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const getRuns = (html: string, isItalic: boolean) => {
  const runs: ProseRun[] = [];
  const opened: string[] = [];
  const fontNames: FontName[] = [];
  let end = 0;
  for (const token of html.matchAll(TOKEN)) {
    if (token[3] === undefined) {
      if (!FONT_NAMES.has(token[2])) {
        throw new UnsupportedProseError(`Justified prose can't hold <${token[2]}>.`);
      }
      const fontName = FONT_NAMES.get(token[2]);
      if (token[1]) {
        opened.pop();
        if (fontName) fontNames.pop();
      } else {
        opened.push(token[0]);
        if (fontName) fontNames.push(fontName);
      }
      continue;
    }
    const source = token[3].replace(ENTITY, (_entity, name: string) => ENTITIES.get(name) ?? "");
    const style = fontNames.at(-1) ?? (isItalic ? "italic" : "regular");
    end += source.length;
    runs.push({
      text: style === "code" ? source.replace(/ /g, " ").replace(/-/g, "‑") : source,
      source,
      style,
      open: opened.join(""),
      close: opened
        .toReversed()
        .map((tag) => `</${tag.slice(1, tag.search(/[ >]/))}>`)
        .join(""),
      end,
    });
  }
  return runs;
};

/** The paragraph set once for every width, shown by container queries. */
export const justifyHtml = (html: string, scope: string, isItalic: boolean) => {
  const runs = getRuns(html, isItalic);
  const getRun = (offset: number) => runs.find((run) => offset < run.end) ?? runs[runs.length - 1];
  const measure = (text: string, style: FontName | undefined) =>
    style === "code"
      ? measureText(text.replace(/ /g, " ").replace(/‑/g, "-"), style) +
        (runs.some((run) => run.style === "code" && run.text === text) ? CODE_EDGES : 0)
      : measureText(text, style ?? "regular");
  const words = prepare(runs, measure);
  const starts = words.starts ?? [];
  const hyphenated = addHyphenation(
    words,
    (word, wordIndex) => (getRun(starts[wordIndex]).style === "code" ? [word] : hyphenate(word)),
    measure,
  );
  const prepared = addKerning(hyphenated, (text, wordIndex) => {
    const run = getRun(starts[wordIndex] + words.words[wordIndex].length - 1);
    return run === getRun(starts[wordIndex + 1]) ? measureText(text, run.style) : 0;
  });

  const getLineHtml = (lineStart: number, lineEnd: number) => {
    let runStart = 0;
    let lineHtml = "";
    for (const run of runs) {
      const pieceStart = Math.max(lineStart, runStart);
      const pieceEnd = Math.min(lineEnd, run.end);
      if (pieceStart < pieceEnd) {
        lineHtml +=
          run.open +
          escapeText(run.source.slice(pieceStart - runStart, pieceEnd - runStart)) +
          run.close;
      }
      runStart = run.end;
    }
    return lineHtml;
  };

  let styles = `.${scope}>.j-line{${Object.entries(getStaticSpacing(prepared))
    .map((entry) => `${entry[0]}:${entry[1]}`)
    .join(";")}}`;
  let bands = "";
  for (const [bandIndex, band] of compileStatic(prepared, MIN_WIDTH, MAX_WIDTH).entries()) {
    if (!band.lines) continue;
    styles += `@container (${band.min}px<=width<${band.max}px){.${scope}-${bandIndex + 1}{display:block}.${scope}-0{display:none}}`;
    bands += `<span class="j-band ${scope} ${scope}-${bandIndex + 1}">`;
    for (const staticLine of band.lines) {
      const line = staticLine.line;
      const lastWord = line.end - 1;
      bands += `<span class="j-line" style="${Object.entries(staticLine.properties)
        .map((entry) => `${entry[0]}:${entry[1]}`)
        .join(";")}">${getLineHtml(
        starts[line.start] + (line.startOffset ?? 0),
        starts[lastWord] + (line.endOffset ?? prepared.words[lastWord].length),
      )}${line.isHyphenated ? '<span class="j-hyphen"></span>' : ""}</span>`;
    }
    bands += "</span>";
  }
  return `<style>${styles}</style><span class="${scope}-0">${html}</span>${bands}`;
};
