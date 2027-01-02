import { dirname } from "node:path";
import { compareBlended, compareSketches, type Comparison } from "./wpt-painter";
import { getOrigin, readSource, isDocument, createPictureReader } from "./wpt-files";

export interface Subtest {
  name: string;
  status: number;
  message: string | null;
}

interface Reference {
  url: string;
  isMatch: boolean;
}

interface Fuzz {
  difference: number;
  pixels: number;
}

const BATCH_NAME_RE = /(?:^|\/)__reftests(?:\.https)?\.html$/;
const MOST_BATCHED = 24;

const getTags = (source: string, name: string) =>
  [
    ...source
      .replaceAll(/<!--[^]*?-->/g, "")
      .matchAll(new RegExp(`<(?:[\\w-]+:)?${name}\\s((?:"[^"]*"|'[^']*'|[^>"'])*)>`, "gi")),
  ].map(
    (tag) =>
      new Map(
        [...tag[1].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((match) => [
          match[1].toLowerCase(),
          (match[2] ?? match[3] ?? match[4]).trim(),
        ]),
      ),
  );

const getFile = (id: string) => id.replace(/[?#].*$/, "");

const getReferences = (id: string): Reference[] => {
  const file = getFile(id);
  return getTags(readSource(file), "link").flatMap((link) => {
    const relation = link.get("rel")?.toLowerCase();
    const address = link.get("href");
    if (address === undefined || (relation !== "match" && relation !== "mismatch")) return [];
    const url = new URL(address, `${getOrigin(id)}/${file}`);
    return [
      {
        url: url.pathname + url.search + url.hash + id.slice(file.length),
        isMatch: relation === "match",
      },
    ];
  });
};

const getFuzz = (id: string): Fuzz => {
  const given = getTags(readSource(getFile(id)), "meta").find(
    (meta) => meta.get("name")?.toLowerCase() === "fuzzy",
  );
  const [difference, pixels] = (given?.get("content") ?? "0;0")
    .split(";")
    .map((range) => Number(/(\d+)\s*$/.exec(range)?.[1] ?? 0));
  return { difference, pixels };
};

export const isReftest = (id: string) =>
  isDocument(id) &&
  !/[-.](?:manual|print|(?:not)?ref\d*)\./.test(id) &&
  !/(?:^|\/)(?:resources|support|reference|references|reftest)\//.test(id) &&
  getReferences(id).length > 0;

export const getBatches = (ids: readonly string[]) => {
  const groups = Map.groupBy(ids, (id) => `${dirname(getFile(id))} ${getOrigin(id)}`);
  return [...groups.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / MOST_BATCHED) }, (_value, index) =>
      getBatch(group.slice(index * MOST_BATCHED, (index + 1) * MOST_BATCHED)),
    ),
  );
};

export const getBatch = (ids: readonly string[]) =>
  `${dirname(getFile(ids[0]))}/__reftests${getOrigin(ids[0]).startsWith("https") ? ".https" : ""}.html?${ids.join("|")}`;

export const getBatched = (id: string) => {
  const [file, ...rest] = id.split("?");
  return BATCH_NAME_RE.test(file) ? rest.join("?").split("|") : undefined;
};

const getBatchMarkup = (ids: readonly string[]) => {
  const urls = new Set(
    ids.flatMap((id) => [`/${id}`, ...getReferences(id).map((reference) => reference.url)]),
  );
  return `<!doctype html>
<meta charset="utf-8">
<body>
<script>
const load = (url) => new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.style = "position: absolute; left: 0; top: 0; width: 800px; height: 600px; border: 0";
  frame.src = url;
  frame.onload = () => resolve(frame);
  window.onmessage = (event) => frame.contentWindow.postMessage(event.data, "*");
  document.body.append(frame);
});
const draw = () => new Promise((resolve) => requestAnimationFrame(resolve));
const settle = () => draw().then(draw);
(async () => {
  const sketches = {};
  for (const url of ${JSON.stringify([...urls])}) {
    const frame = await load(url);
    const page = frame.contentDocument;
    if (page.activeElement === page.body) page.querySelector("[autofocus]")?.focus({ preventScroll: true });
    await page.fonts.ready;
    const isWaiting = () => /(?:^|\\s)(?:reftest|ref-test)-wait(?:\\s|$)/.test(frame.contentDocument.documentElement.getAttribute("class") ?? "");
    const hasWaited = isWaiting();
    await settle();
    if (hasWaited || isWaiting()) {
      if (isWaiting()) frame.contentDocument.documentElement.dispatchEvent(new frame.contentWindow.Event("TestRendered", { bubbles: true }));
      for (let count = 0; count < 600 && isWaiting(); count += 1) await draw();
      await settle();
    }
    sketches[url] = isWaiting() ? "" : await tlaUser({ kind: "host", view: frame.contentWindow, key: "sketch", name: "" });
    frame.remove();
  }
  window.__wptrunner_report = JSON.stringify({ sketches });
})();
</script>`;
};

const isWithin = (comparison: Comparison, fuzz: Fuzz) =>
  comparison.kind === "same" ||
  (comparison.kind === "different" &&
    comparison.pixels <= fuzz.pixels &&
    comparison.difference <= fuzz.difference);

const getComparisonText = (comparison: Comparison) =>
  comparison.kind === "same"
    ? "nothing differs"
    : comparison.kind === "unknown"
      ? `the runner can't paint ${comparison.what}`
      : `${comparison.pixels} pixels differ, the first at ${comparison.pointX},${comparison.pointY}`;

export const comparePair = (id: string, sketches: Record<string, string>): Subtest => {
  const name = "looks like its reference";
  const own = sketches[`/${id}`];
  if (own === "") return { name, status: 2, message: "the test is still waiting" };
  const fuzz = getFuzz(id);
  const readPicture = createPictureReader();
  const compare = (other: string) => {
    const comparison = compareSketches(own, other, readPicture);
    const isAtEdges = comparison.kind === "different" && comparison.pixels <= fuzz.pixels;
    return isAtEdges && comparison.difference > fuzz.difference
      ? compareBlended(own, other, readPicture)
      : comparison;
  };
  const pairs = getReferences(id).map((reference) => ({
    isMatch: reference.isMatch,
    comparison: compare(sketches[reference.url]),
  }));
  const matches = pairs.filter((pair) => pair.isMatch);
  const isGood =
    (matches.length === 0 || matches.some((pair) => isWithin(pair.comparison, fuzz))) &&
    pairs.every((pair) => pair.isMatch || pair.comparison.kind === "different");
  const isUnknown = pairs.some((pair) => pair.comparison.kind === "unknown");
  return {
    name,
    status: isGood ? 0 : isUnknown ? 4 : 1,
    message: isGood ? null : pairs.map((pair) => getComparisonText(pair.comparison)).join(" and "),
  };
};

export const getOwnMarkup = (id: string) => {
  const batched = getBatched(id);
  return batched === undefined ? undefined : getBatchMarkup(batched);
};
