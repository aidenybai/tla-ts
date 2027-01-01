import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { chromium } from "playwright-core";
import type { Page, Route } from "playwright-core";
import { CONFORMANCE_DIRECTORY, getOption, listFiles, writeLines } from "./corpora";
import { getModelFont } from "./model-font";
import { ScriptUsageError } from "./errors";
import {
  APPS_DIRECTORY,
  createPictureReader,
  getOrigin,
  OWN_PAGES,
  readResource,
  root,
} from "./wpt-files";
import {
  getObservedId,
  getObservedMarkup,
  MODEL_FONT_RULE,
  type Observation,
  type ObservedReport,
} from "./web-observer";
import type { Canvas } from "./wpt-canvas";
import { HEIGHT, paintSketch, WIDTH } from "./wpt-painter";
import { decodePicture } from "./wpt-pictures";
import { isReftest } from "./wpt-reftests";
import { isRunnerWorker, runWorker, serveTests } from "./wpt-runner";

const MOST_OBSERVED = 12;
const MOST_CHANNEL_DIFFERENCE = 10;
const MOST_SHOWN = 6;
const RECT_SLACK = 0.05;
const REPORT_PATH = join(CONFORMANCE_DIRECTORY, "chromium.json");

interface BrowserView {
  report: ObservedReport;
  screenshots: Map<string, Uint8Array>;
}

interface Difference {
  kind: "rect" | "style" | "log" | "pixels" | "stop";
  at: string;
  model: string;
  browser: string;
}

interface Explanation extends Difference {
  page: string;
  reason: string;
}

interface TextPart {
  kind: string;
}

interface PageRecord {
  id: string;
  differences: Difference[];
}

const explanations: Explanation[] = JSON.parse(
  readFileSync(join(CONFORMANCE_DIRECTORY, "chromium-divergences.json"), "utf8"),
);

const isClose = (picture: Canvas, spot: number, pixels: Uint8Array, other: number) => {
  const ink = picture.pixels[spot];
  if (ink < 0) return true;
  return (
    Math.abs(((ink >> 16) & 255) - pixels[other * 4]) <= MOST_CHANNEL_DIFFERENCE &&
    Math.abs(((ink >> 8) & 255) - pixels[other * 4 + 1]) <= MOST_CHANNEL_DIFFERENCE &&
    Math.abs((ink & 255) - pixels[other * 4 + 2]) <= MOST_CHANNEL_DIFFERENCE
  );
};

const getLetterPixels = (sketch: string): Canvas => {
  const rows: TextPart[] = JSON.parse(sketch);
  const texts = rows.filter((row) => row.kind === "text");
  return paintSketch(
    JSON.stringify(texts.map((row) => ({ ...row, color: "rgb(0, 0, 0)" }))),
    createPictureReader(),
    { hasBoxLetters: true },
  );
};

const isMatched = (
  picture: Canvas,
  letters: Canvas,
  pixels: Uint8Array,
  column: number,
  row: number,
) => {
  const spot = row * WIDTH + column;
  if (isClose(picture, spot, pixels, spot)) return true;
  let isInBrowser = false;
  let isInModel = false;
  let isNearLetter = false;
  const least = [255, 255, 255];
  const most = [0, 0, 0];
  for (let down = -1; down <= 1; down += 1) {
    for (let across = -1; across <= 1; across += 1) {
      const nextColumn = column + across;
      const nextRow = row + down;
      if (nextColumn < 0 || nextColumn >= WIDTH || nextRow < 0 || nextRow >= HEIGHT) continue;
      const near = nextRow * WIDTH + nextColumn;
      isInBrowser ||= isClose(picture, spot, pixels, near);
      isInModel ||= isClose(picture, near, pixels, spot);
      isNearLetter ||= letters.pixels[near] === 0;
      for (const [index, shift] of [16, 8, 0].entries()) {
        const channel = (picture.pixels[near] >> shift) & 255;
        least[index] = Math.min(least[index], channel);
        most[index] = Math.max(most[index], channel);
      }
    }
  }
  return (
    isInBrowser ||
    isInModel ||
    (isNearLetter &&
      least.every(
        (channel, index) =>
          channel <= pixels[spot * 4 + index] && pixels[spot * 4 + index] <= most[index],
      ))
  );
};

const comparePictures = (sketch: string, pixels: Uint8Array): Difference[] => {
  const picture = paintSketch(sketch, createPictureReader(), { hasBoxLetters: true });
  const letters = getLetterPixels(sketch);
  let count = 0;
  let left = WIDTH;
  let top = HEIGHT;
  let right = 0;
  let bottom = 0;
  for (let row = 0; row < HEIGHT; row += 1) {
    for (let column = 0; column < WIDTH; column += 1) {
      if (isMatched(picture, letters, pixels, column, row)) continue;
      count += 1;
      left = Math.min(left, column);
      top = Math.min(top, row);
      right = Math.max(right, column + 1);
      bottom = Math.max(bottom, row + 1);
    }
  }
  if (count === 0) return [];
  const spot = top * WIDTH + left;
  return [
    {
      kind: "pixels",
      at: `${left},${top} to ${right},${bottom}`,
      model: `${count} pixels, ${picture.pixels[spot].toString(16)} at the corner`,
      browser: Buffer.from(pixels.subarray(spot * 4, spot * 4 + 3)).toString("hex"),
    },
  ];
};

const NUMBER_RE = /-?\d*\.?\d+(?:e[-+]?\d+)?/g;

const isSameText = (own: string, other: string) => {
  if (own === other) return true;
  if (own.replace(NUMBER_RE, "0") !== other.replace(NUMBER_RE, "0")) return false;
  const numbers = other.match(NUMBER_RE) ?? [];
  return (own.match(NUMBER_RE) ?? []).every(
    (number, index) => Math.abs(Number(number) - Number(numbers[index])) <= RECT_SLACK,
  );
};

const isExplained = (id: string, difference: Difference) =>
  explanations.some(
    (one) =>
      id.startsWith(one.page) &&
      one.kind === difference.kind &&
      difference.at.endsWith(one.at) &&
      one.model === difference.model &&
      one.browser === difference.browser,
  );

const compareLogs = (id: string, model: readonly string[], browser: readonly string[]) => {
  const isExtra = (own: string, other: string) =>
    isExplained(id, { kind: "log", at: "", model: own, browser: other });
  let modelIndex = 0;
  let browserIndex = 0;
  while (modelIndex < model.length || browserIndex < browser.length) {
    const own = model[modelIndex] ?? "nothing";
    const other = browser[browserIndex] ?? "nothing";
    const isSame = isSameText(own, other);
    const isModelExtra = !isSame && isExtra(own, "nothing");
    const isBrowserExtra = !isSame && !isModelExtra && isExtra("nothing", other);
    if (!isSame && !isModelExtra && !isBrowserExtra) {
      return {
        kind: "log" as const,
        at: `entry ${modelIndex} after ${model[modelIndex - 1] ?? "the start"}`,
        model: own,
        browser: other,
      };
    }
    if (!isBrowserExtra) modelIndex += 1;
    if (!isModelExtra) browserIndex += 1;
  }
  return undefined;
};

const compareObservations = (
  id: string,
  model: Observation,
  browser: Observation,
): Difference[] => {
  const differences: Difference[] = [];
  for (const path of new Set([...Object.keys(browser.rects), ...Object.keys(model.rects)])) {
    const own = model.rects[path];
    const other = browser.rects[path];
    if (own === undefined || other === undefined) {
      differences.push({
        kind: "rect",
        at: path,
        model: own === undefined ? "no such element" : own.join(" "),
        browser: other === undefined ? "no such element" : other.join(" "),
      });
    } else if (own.some((side, index) => Math.abs(side - other[index]) > RECT_SLACK)) {
      differences.push({
        kind: "rect",
        at: path,
        model: own.join(" "),
        browser: other.join(" "),
      });
    }
  }
  for (const [path, styles] of Object.entries(browser.styles)) {
    const own = model.styles[path];
    if (own === undefined) continue;
    for (const [name, value] of Object.entries(styles)) {
      if (!isSameText(own[name], value)) {
        differences.push({
          kind: "style",
          at: `${path} ${name}`,
          model: own[name],
          browser: value,
        });
      }
    }
  }
  for (const failure of browser.log.filter((entry) => entry.startsWith("error "))) {
    differences.push({ kind: "stop", at: "a script", model: "", browser: failure });
  }
  if (process.argv.includes("--logs")) {
    console.log(`DOM.tla\n${model.log.join("\n")}\nChromium\n${browser.log.join("\n")}`);
  }
  const difference = compareLogs(id, model.log, browser.log);
  return difference === undefined ? differences : [...differences, difference];
};

const answerRoute = async (route: Route, id: string) => {
  const url = new URL(route.request().url());
  const path = decodeURIComponent(url.pathname.slice(1));
  const markup = path.startsWith("__observed") ? getObservedMarkup(id) : undefined;
  if (markup !== undefined) {
    await route.fulfill({ contentType: "text/html; charset=utf-8", body: markup });
    return;
  }
  const resource = readResource(path, url.origin).at(0);
  if (resource === undefined || resource.status === 404) {
    await route.fulfill({ status: 404, body: "" });
    return;
  }
  const charset = resource.charset === undefined ? "utf-8" : resource.charset;
  const isText = /^text\/|javascript|json|xml/.test(resource.type);
  await route.fulfill({
    status: resource.status ?? 200,
    headers: {
      "content-type": isText ? `${resource.type}; charset=${charset}` : resource.type,
      ...Object.fromEntries(resource.headers ?? []),
    },
    body: typeof resource.source === "string" ? resource.source : Buffer.from(resource.source),
  });
};

const getInstalledFonts = () => ({
  ModelDefault: getModelFont().toString("base64"),
  Ahem: readFileSync(join(root, "fonts/Ahem.ttf")).toString("base64"),
});

const viewInBrowser = async (page: Page, id: string): Promise<BrowserView> => {
  const screenshots = new Map<string, Uint8Array>();
  await page.addInitScript(`{
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(${JSON.stringify(MODEL_FONT_RULE)});
    document.adoptedStyleSheets = [sheet];
    for (const [name, text] of Object.entries(${JSON.stringify(getInstalledFonts())})) {
      const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
      for (const style of ["normal", "italic"]) {
        document.fonts.add(new FontFace(name, bytes, { style, weight: "1 1000" }));
      }
    }
  }`);
  await page.exposeFunction("tlaUser", async (act: { name?: string }) => {
    const png = await page.screenshot({ type: "png" });
    const picture = decodePicture(png);
    if (picture !== undefined) screenshots.set(act.name ?? "", picture.octets);
    return "";
  });
  await page.route("**/*", (route) => answerRoute(route, id));
  await page.goto(`${getOrigin(id)}/${id}`);
  await page.waitForFunction("window.__wptrunner_report !== undefined", undefined, { timeout: 0 });
  const report = await page.evaluate<string>("window.__wptrunner_report");
  return { report: JSON.parse(report), screenshots };
};

const getPages = (prefixes: readonly string[]) => {
  const directory = join(CONFORMANCE_DIRECTORY, "pages");
  const own = existsSync(directory)
    ? readdirSync(directory)
        .filter((name) => name.endsWith(".html"))
        .map((name) => `${OWN_PAGES}${name}`)
    : [];
  const files = [...new Set(prefixes.map((prefix) => dirname(prefix)))]
    .filter((folder) => existsSync(join(root, folder)))
    .flatMap((folder) => listFiles(join(root, folder)))
    .map((path) => relative(root, path))
    .filter((id) => isReftest(id));
  return prefixes.length === 0
    ? own
    : [...own, ...new Set(files)].filter((id) => prefixes.some((prefix) => id.startsWith(prefix)));
};

const buildApps = () => {
  const directory = join(CONFORMANCE_DIRECTORY, "pages/apps");
  const build = spawnSync(
    "bun",
    [
      "build",
      ...readdirSync(directory).map((name) => join(directory, name)),
      "--target=browser",
      "--format=iife",
      "--jsx-runtime=automatic",
      '--define=process.env.NODE_ENV="production"',
      "--outdir",
      APPS_DIRECTORY,
    ],
    {
      env: { ...process.env, NODE_ENV: "production" },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  if (build.status !== 0) throw new ScriptUsageError("Bun can't bundle the pages' apps");
};

const reportPage = (record: PageRecord) => {
  const counts = Map.groupBy(record.differences, (difference) => difference.kind);
  const summary = [...counts].map((entry) => `${entry[1].length} ${entry[0]}`).join(", ");
  console.log(`${summary === "" ? "SAME" : "DIFF"} ${record.id} ${summary}`);
  for (const list of counts.values()) {
    for (const difference of list.slice(0, MOST_SHOWN)) {
      console.log(
        `  ${difference.kind} ${difference.at}: ${difference.model} / ${difference.browser}`,
      );
    }
  }
};

const runComparison = async () => {
  const values = new Set([getOption("--wpt"), getOption("--jobs"), getOption("--chromium")]);
  const prefixes = process.argv
    .slice(2)
    .filter((argument) => !argument.startsWith("--") && !values.has(argument));
  const pages = getPages(prefixes);
  const [written, tests] = [true, false].map((isOwn) =>
    pages.filter((id) => id.startsWith(OWN_PAGES) === isOwn),
  );
  const queue = written.map((id) => getObservedId([id]));
  for (let start = 0; start < tests.length; start += MOST_OBSERVED) {
    queue.push(getObservedId(tests.slice(start, start + MOST_OBSERVED)));
  }
  buildApps();
  const browser = await chromium.launch({ executablePath: getOption("--chromium") });
  const records: PageRecord[] = [];
  const addRecord = (record: PageRecord) => {
    records.push(record);
    reportPage(record);
  };
  const compareRun = async (ids: readonly string[], own: ObservedReport) => {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      ignoreHTTPSErrors: true,
      locale: "en-US",
      timezoneId: "UTC",
    });
    const view = await viewInBrowser(await context.newPage(), getObservedId(ids));
    for (const id of ids) {
      const observed = view.report.observations[id];
      const model = own.observations[id];
      const pixels = view.screenshots.get(id);
      const differences =
        model === undefined || observed === undefined || pixels === undefined
          ? [
              {
                kind: "stop" as const,
                at: id,
                model: model === undefined ? (own.error ?? "nothing") : "a report",
                browser: observed === undefined ? (view.report.error ?? "nothing") : "a report",
              },
            ]
          : [
              ...compareObservations(id, model, observed),
              ...comparePictures(own.sketches[id], pixels),
            ];
      addRecord({ id, differences: differences.filter((one) => !isExplained(id, one)) });
    }
    await context.close();
  };
  const comparisons: Promise<void>[] = [];
  await Promise.all(
    Array.from({ length: Math.min(Number(getOption("--jobs") ?? 2), queue.length) }, async () => {
      while (queue.length > 0) {
        await runWorker(queue, (run) => {
          if (run.kind === "observed") comparisons.push(compareRun(run.ids, run.report));
          if (run.kind === "stopped") {
            addRecord({
              id: run.id,
              differences: [{ kind: "stop", at: run.id, model: run.reason, browser: "" }],
            });
          }
        });
      }
    }),
  );
  await Promise.all(comparisons);
  await browser.close();
  const same = records.filter((record) => record.differences.length === 0).length;
  console.log(`${same} of ${records.length} pages are the same in DOM.tla and Chromium`);
  if (process.argv.includes("--record")) {
    writeLines(
      REPORT_PATH,
      records.toSorted((left, right) => (left.id < right.id ? -1 : 1)),
    );
  }
};

if (isRunnerWorker) serveTests();
else await runComparison();
