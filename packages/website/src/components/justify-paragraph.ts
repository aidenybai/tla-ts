import { prepare, solve } from "@kitlangton/justice";

const getInlineEdges = (element: Element) => {
  const style = getComputedStyle(element);
  return (
    parseFloat(style.paddingLeft) +
    parseFloat(style.paddingRight) +
    parseFloat(style.borderLeftWidth) +
    parseFloat(style.borderRightWidth)
  );
};

export const justifyParagraph = (paragraph: HTMLElement) => {
  for (const piece of paragraph.querySelectorAll("[data-justified]")) {
    piece.replaceWith(...piece.childNodes);
  }
  paragraph.normalize();
  const lineCount = Math.round(
    paragraph.clientHeight / parseFloat(getComputedStyle(paragraph).lineHeight),
  );
  const hasBlocks = Array.from(paragraph.querySelectorAll("*")).some(
    (element) => getComputedStyle(element).display !== "inline",
  );
  if (hasBlocks) return;

  const nodes: Text[] = [];
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) nodes.push(node);
  }
  const runs = nodes.map((node) => {
    const element = node.parentElement ?? paragraph;
    return {
      text:
        getComputedStyle(element).whiteSpace === "nowrap"
          ? node.data.replace(/\s/g, " ")
          : node.data,
      style: element,
    };
  });

  const probes = new Map<HTMLElement, Map<string, HTMLSpanElement>>();
  prepare(runs, (text, element = paragraph) => {
    const elementProbes = probes.get(element) ?? new Map<string, HTMLSpanElement>();
    probes.set(element, elementProbes);
    if (!elementProbes.has(text)) {
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
      probe.textContent = text;
      element.append(probe);
      elementProbes.set(text, probe);
    }
    return 1;
  });
  const prepared = prepare(runs, (text, element = paragraph) => {
    const width = probes.get(element)?.get(text)?.getBoundingClientRect().width ?? 0;
    const isWholeElement = element !== paragraph && text.length === element.textContent.length;
    return isWholeElement ? width + getInlineEdges(element) : width;
  });
  for (const elementProbes of probes.values()) {
    for (const probe of elementProbes.values()) probe.remove();
  }
  if (!prepared.starts || prepared.words.length === 0) return;

  const layout = solve(
    prepared,
    paragraph.getBoundingClientRect().width - getInlineEdges(paragraph),
    { lines: lineCount > 0 ? lineCount : "ragged", hanging: 0.5, explicitHyphenPenalty: 1000 },
  );
  let nodeStart = 0;
  for (const node of nodes) {
    const nodeEnd = nodeStart + node.length;
    const isUnbreakable = getComputedStyle(node.parentElement ?? paragraph).whiteSpace === "nowrap";
    for (const line of layout.lines.toReversed()) {
      const lastWord = line.end - 1;
      const lineStart = prepared.starts[line.start] + (line.startOffset ?? 0);
      const lineEnd =
        prepared.starts[lastWord] + (line.endOffset ?? prepared.words[lastWord].length);
      const pieceStart = Math.max(lineStart, nodeStart);
      const pieceEnd = Math.min(lineEnd, nodeEnd);
      if (pieceStart >= pieceEnd) continue;
      const piece = document.createElement("span");
      piece.dataset.justified = "";
      piece.style.whiteSpace = "nowrap";
      piece.style.letterSpacing = `${line.tracking}px`;
      if (!isUnbreakable) piece.style.wordSpacing = `${line.wordSpacing}px`;
      if (pieceStart === lineStart) piece.style.marginLeft = `${-line.opening}px`;
      const range = new Range();
      range.setStart(node, pieceStart - nodeStart);
      range.setEnd(node, pieceEnd - nodeStart);
      range.surroundContents(piece);
      if (
        pieceEnd === lineEnd &&
        line.endOffset !== undefined &&
        line.endOffset < prepared.words[lastWord].length
      ) {
        const breakPoint = document.createElement("wbr");
        breakPoint.dataset.justified = "";
        piece.after(breakPoint);
      }
    }
    nodeStart = nodeEnd;
  }
};
