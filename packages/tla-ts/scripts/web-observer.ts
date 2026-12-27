export interface Observation {
  rects: Record<string, number[]>;
  styles: Record<string, Record<string, string>>;
  log: string[];
}

export interface ObservedReport {
  observations: Record<string, Observation>;
  sketches: Record<string, string>;
}

const OBSERVED_NAME = "__observed";
const OBSERVED_NAME_RE = /(?:^|\/)__observed(?:\.https)?\.html$/;

const PROPERTIES = `
  display position float clear visibility opacity
  z-index box-sizing width height min-width min-height
  max-width max-height aspect-ratio top right bottom
  left overflow-x overflow-y order transform border-top-style
  border-top-color border-top-left-radius border-collapse color background-color background-image
  background-position cursor font-size font-weight font-style line-height
  letter-spacing text-align text-indent text-transform text-decoration-line white-space
  word-spacing vertical-align direction writing-mode list-style-type unicode-bidi
  flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items
  align-self align-content justify-content justify-items justify-self row-gap
  column-gap grid-template-columns grid-template-rows grid-auto-flow grid-row-start grid-column-start
  table-layout caption-side pointer-events margin-top margin-right margin-bottom
  margin-left padding-top padding-right padding-bottom padding-left border-top-width
  border-right-width border-bottom-width border-left-width
`
  .trim()
  .split(/\s+/);

const EVENTS = `
  click dblclick mousedown mouseup mouseover mouseout
  mouseenter mouseleave pointerdown pointerup pointerover pointerout
  focus blur focusin focusout keydown keyup
  beforeinput input change submit reset invalid
  toggle beforetoggle close cancel select formdata
`
  .trim()
  .split(/\s+/);

const MOST_STYLED = 60;

const isObservedName = (id: string) => OBSERVED_NAME_RE.test(id.replace(/\?.*$/, ""));

export const getObservedId = (urls: readonly string[]) =>
  `${OBSERVED_NAME}${urls[0].includes(".https.") ? ".https" : ""}.html?${urls.join("|")}`;

export const getObservedUrls = (id: string) =>
  isObservedName(id) ? id.slice(id.indexOf("?") + 1).split("|") : undefined;

export const getObservedMarkup = (id: string) => {
  const urls = getObservedUrls(id);
  return urls === undefined ? undefined : getObserverMarkup(urls);
};

const getObserverMarkup = (urls: readonly string[]) => `<!doctype html>
<meta charset="utf-8">
<body>
<script>
const properties = ${JSON.stringify(PROPERTIES)};
const events = ${JSON.stringify(EVENTS)};
const load = (url) => new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.style = "position: absolute; left: 0; top: 0; width: 800px; height: 600px; border: 0";
  frame.src = url;
  frame.onload = () => resolve(frame);
  document.body.append(frame);
});
const draw = () => new Promise((resolve) => requestAnimationFrame(resolve));
const getPath = (node) => {
  if (node === null || node === undefined) return "null";
  if (node.nodeType === undefined) return "window";
  if (node.nodeType === 9) return "document";
  if (node.nodeType === 11) return "root of " + getPath(node.host);
  if (node.nodeType !== 1) return node.nodeName + " in " + getPath(node.parentNode);
  const parent = node.parentNode;
  const place = parent === null ? "" : ":" + [...parent.children].indexOf(node);
  const above = parent === null || parent.nodeType === 9 ? "" : getPath(parent) + ">";
  return above + node.localName + place;
};
const getStyles = (view, one) => {
  const style = view.getComputedStyle(one);
  return Object.fromEntries(properties.map((name) => [name, style.getPropertyValue(name)]));
};
const watch = (view, log) => {
  for (const type of events) {
    view.addEventListener(type, (event) => log.push(
      type + " at " + getPath(event.target) + (event.isTrusted ? "" : " untrusted") + (event.cancelable ? " cancelable" : "")
    ), true);
  }
  new view.MutationObserver((records) => {
    for (const record of records) {
      log.push([record.type, getPath(record.target), record.attributeName ?? "", record.oldValue ?? "",
        [...record.addedNodes].map((node) => node.nodeName).join(), [...record.removedNodes].map((node) => node.nodeName).join()].join(" | "));
    }
  }).observe(view.document, { subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true, characterDataOldValue: true });
};
const act = async (view, log) => {
  const doc = view.document;
  doc.addEventListener("submit", (event) => event.preventDefault());
  doc.addEventListener("click", (event) => { if (event.target.closest?.("a[href]")) event.preventDefault(); });
  for (const one of [...doc.querySelectorAll("a[href], button, input, select, textarea, summary, label, [tabindex], [onclick]")].slice(0, 24)) {
    if (!one.isConnected) continue;
    log.push("-- focus " + getPath(one));
    one.focus?.();
    log.push("active " + getPath(doc.activeElement));
    if (!/^(?:file|color|date|time|month|week|datetime-local)$/.test(one.type ?? "") && one.localName !== "select") {
      log.push("-- click " + getPath(one));
      one.click?.();
    }
    await draw();
  }
};
(async () => {
  const observations = {};
  const sketches = {};
  for (const url of ${JSON.stringify(urls)}) {
    const frame = await load(url);
    const view = frame.contentWindow;
    const doc = frame.contentDocument;
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.textContent = ":where(html, input, button, select, textarea, code, kbd, samp, tt, pre) { font-family: ModelDefault }";
    doc.documentElement.append(style);
    if (window.getModelFont !== undefined) {
      const bytes = Uint8Array.from(atob(await getModelFont()), (letter) => letter.charCodeAt(0));
      for (const style of ["normal", "italic"]) {
        const face = new view.FontFace("ModelDefault", bytes, { style, weight: "1 1000" });
        doc.fonts.add(face);
        await face.load();
      }
    }
    await doc.fonts.ready;
    await draw();
    await draw();
    sketches[url] = await tlaUser({ kind: "host", view, key: "sketch", name: url });
    const elements = [...doc.querySelectorAll("*")].filter((one) => one !== style).slice(0, 200);
    const rects = {};
    const styles = {};
    for (const one of elements) {
      const rect = one.getBoundingClientRect();
      rects[getPath(one)] = [rect.left, rect.top, rect.width, rect.height].map((side) => Math.round(side * 64) / 64 + 0);
    }
    for (const one of elements.slice(0, ${MOST_STYLED} / ${urls.length})) styles[getPath(one)] = getStyles(view, one);
    const log = view.observed ?? [];
    watch(view, log);
    await act(view, log);
    await draw();
    observations[url] = { rects, styles, log };
    frame.remove();
  }
  window.__wptrunner_report = JSON.stringify({ observations, sketches });
})().catch((error) => { window.__wptrunner_report = JSON.stringify({ observations: {}, sketches: {}, error: String(error) }); });
</script>`;
