import { addHyphenation, addKerning, prepare, type Run } from "fast-justify";
import { hyphenate } from "fast-justify/english";
import { renderStatic } from "fast-justify/static";
import { UnsupportedProseError } from "./errors";
import { BODY_SIZE, type FontName, measureText } from "./measure-text";

const MIN_WIDTH = 240;
const MAX_WIDTH = 596;
const CODE_EDGE = 5;
const STYLESHEET = /^<style>@scope\{(.*?)\}<\/style>/s;
const INLINE_STYLE = /style="[^"]*"/g;
const PIXELS = /(-?[\d.]+)px/g;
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
  style: FontName;
  open: string;
  close: string;
}

const getRuns = (html: string, isItalic: boolean) => {
  const runs: ProseRun[] = [];
  const opened: string[] = [];
  const fontNames: FontName[] = [];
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
    runs.push({
      text: style === "code" ? source.replace(/\s+/g, " ") : source,
      style,
      open: opened.join(""),
      close: opened
        .toReversed()
        .map((tag) => `</${tag.slice(1, tag.search(/[ >]/))}>`)
        .join(""),
    });
  }
  return runs;
};

const getEmLengths = (style: string) =>
  style.replace(PIXELS, (_length, pixels: string) => `${Number(pixels) / BODY_SIZE}em`);

/** The paragraph set once for every width, shown by container queries. */
export const justifyHtml = (html: string, isItalic: boolean, id: string) => {
  const measure = (text: string, run: ProseRun | undefined) =>
    measureText(text, run?.style ?? "regular");
  const prepared = addKerning(
    addHyphenation(
      prepare(
        getRuns(html, isItalic).map((run): Run<ProseRun> =>
          run.style === "code"
            ? {
                kind: "unbreakable",
                text: run.text,
                style: run,
                startEdge: CODE_EDGE,
                endEdge: CODE_EDGE,
              }
            : { text: run.text, style: run },
        ),
        measure,
      ),
      hyphenate,
      measure,
    ),
    measure,
  );
  const markup = renderStatic(prepared, MIN_WIDTH, MAX_WIDTH, {
    renderRun: (text, run) => (run === undefined ? text : run.open + text + run.close),
  });
  const sheet = STYLESHEET.exec(markup);
  if (!sheet) throw new UnsupportedProseError("Expected a scoped stylesheet from fast-justify.");
  return {
    css: getEmLengths(sheet[1]).replaceAll(":scope", `#${id}`),
    html: markup.slice(sheet[0].length).replace(INLINE_STYLE, getEmLengths),
  };
};
