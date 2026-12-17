import { cubicBezier } from "motion";
import { useEffect, useRef } from "react";
import { npmBugs } from "virtual:bugs";
import { featuredBugs } from "virtual:site-data";
import { LOGO_PATH } from "@/lib/logo";
import type { BugListing, ContentSection, DiffHunk } from "@/lib/site-data";
import { BUGS_ROUTE } from "@/router";

const STAGE = { width: 1920, height: 1080 };
const LOOP_MS = 15_000;
const HERO_SLUG = "effect";
const CODE_MS = 300;
const TRACE_MS = 1700;
const TRACE_EACH_MS = 550;
const FIX_MS = 5000;
const FIX_EACH_MS = 90;
const PASS_MS = 6500;
const PULL_MS = [7600, 11_800];
const COUNT_MS = 10_900;
const TITLE_MS = [12_900, 13_500];
const TILE = { width: 480, height: 270, gap: 28 };
const COLUMNS = 44;
const NEAR_PX = 90;
const CODE = { left: 150, top: 230, size: 24, line: 42, gutter: 90 };
const PULL_EASE = cubicBezier(0.6, 0, 0.2, 1);
const INK = "#ededed";
const MUTED = "#8a8a8a";
const FAINT = "#5a5a5a";
const GREEN = "#4ade80";
const RED = "#ff4d4d";

const getEased = (from: number, to: number, time: number) => {
  const progress = Math.min(1, Math.max(0, (time - from) / (to - from)));
  return progress * progress * (3 - 2 * progress);
};

interface Tile {
  bug: BugListing;
  column: number;
  row: number;
  lines: string[];
  logo: Path2D | undefined;
  logoScale: number;
}

interface Hero {
  bug: BugListing;
  path: string;
  lines: DiffHunk["lines"];
  call: string;
  result: string;
  failure: string;
}

interface Fonts {
  mono: string;
  sans: string;
  serif: string;
}

const getHero = (bug: BugListing, sections: ContentSection[]): Hero | undefined => {
  const blocks = sections.flatMap((section) => section.blocks);
  const diff = blocks.find((block) => block.kind === "diff");
  const model = blocks.find((block) => block.kind === "model");
  const output = blocks.find((block) => block.kind === "code");
  const step = model?.trace.at(-1);
  if (!diff || !step || !output) return undefined;
  return {
    bug,
    path: diff.path,
    lines: diff.hunks[0].lines.slice(
      0,
      diff.hunks[0].lines.findLastIndex((line) => line.kind !== "context") + 2,
    ),
    call: step.call ?? "",
    result: step.variables.at(-1) ?? "",
    failure: output.source.lines[0].map((token) => token.content).join(""),
  };
};

const wrapTitle = (context: CanvasRenderingContext2D, title: string, width: number) => {
  const lines: string[] = [];
  let line = "";
  for (const word of title.replaceAll("`", "").split(" ")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (context.measureText(next).width > width && line !== "") {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  return lines.slice(0, 4);
};

const createTiles = (context: CanvasRenderingContext2D, hero: BugListing, fonts: Fonts) => {
  const found = [...featuredBugs, ...npmBugs].filter((bug) => bug.slug !== hero.slug);
  const rows = Math.floor((found.length + 1) / COLUMNS);
  const listings = found.slice(0, rows * COLUMNS - 1);
  const middle = Math.floor(rows / 2) * COLUMNS + Math.floor(COLUMNS / 2);
  context.font = `500 30px ${fonts.sans}`;
  return [...listings.slice(0, middle), hero, ...listings.slice(middle)].map(
    (bug, index): Tile => ({
      bug,
      column: index % COLUMNS,
      row: Math.floor(index / COLUMNS),
      lines: wrapTitle(context, bug.title, TILE.width - 64),
      logo: bug.logo ? new Path2D(bug.logo.path) : undefined,
      logoScale: bug.logo ? 26 / Number(bug.logo.viewBox.split(" ")[3]) : 1,
    }),
  );
};

const drawCode = (context: CanvasRenderingContext2D, hero: Hero, fonts: Fonts, time: number) => {
  const failed = getEased(TRACE_MS + TRACE_EACH_MS * 2, TRACE_MS + TRACE_EACH_MS * 2 + 250, time);
  context.textBaseline = "middle";
  context.textAlign = "left";
  let top = CODE.top;
  let added = 0;
  for (const line of hero.lines) {
    const grown =
      line.kind === "addition" ? getEased(0, 220, time - FIX_MS - added++ * FIX_EACH_MS) : 1;
    if (grown === 0) continue;
    const middle = top + (CODE.line * grown) / 2;
    const tint = line.kind === "addition" ? GREEN : line.kind === "deletion" ? RED : undefined;
    if (tint) {
      context.globalAlpha = 0.16 * (line.kind === "deletion" ? failed : grown);
      context.fillStyle = tint;
      context.fillRect(CODE.left - 24, top, STAGE.width - CODE.left * 2 + 48, CODE.line * grown);
    }
    context.globalAlpha = grown * getEased(CODE_MS, CODE_MS + 400, time);
    context.font = `${CODE.size}px ${fonts.mono}`;
    context.fillStyle = FAINT;
    context.fillText(String(line.number), CODE.left, middle);
    let left = CODE.left + CODE.gutter;
    for (const token of line.tokens) {
      context.fillStyle = token.style["--token-dark"] ?? INK;
      context.fillText(token.content, left, middle);
      left += context.measureText(token.content).width;
    }
    top += CODE.line * grown;
  }
  const fixed = getEased(FIX_MS - 300, FIX_MS, time);
  const notes = [
    { text: hero.call, color: INK },
    { text: hero.result, color: INK },
    { text: hero.failure, color: RED },
  ];
  context.font = `28px ${fonts.mono}`;
  for (const [index, note] of notes.entries()) {
    context.globalAlpha = getEased(0, 250, time - TRACE_MS - index * TRACE_EACH_MS) * (1 - fixed);
    context.fillStyle = note.color;
    context.fillText(note.text, CODE.left + CODE.gutter, top + 90 + index * 52);
  }
  context.globalAlpha = getEased(PASS_MS, PASS_MS + 250, time);
  context.fillStyle = GREEN;
  context.fillText(
    "Model checking completed. No error has been found.",
    CODE.left + CODE.gutter,
    top + 70,
  );
  context.globalAlpha = getEased(CODE_MS, CODE_MS + 400, time);
  context.font = `22px ${fonts.mono}`;
  context.fillStyle = MUTED;
  context.textAlign = "right";
  context.fillText(hero.path, STAGE.width - CODE.left + 24, 96);
  context.textAlign = "left";
  context.font = `500 40px ${fonts.sans}`;
  context.fillStyle = INK;
  context.fillText(hero.bug.title.replaceAll("`", ""), CODE.left - 24, 164);
};

const drawMark = (context: CanvasRenderingContext2D, left: number, top: number, size: number) => {
  context.save();
  context.translate(left, top);
  context.scale(size / 9, size / 9);
  context.fill(new Path2D(LOGO_PATH));
  context.restore();
};

const drawFrame = (
  context: CanvasRenderingContext2D,
  hero: Hero,
  tiles: Tile[],
  fonts: Fonts,
  time: number,
) => {
  const rows = Math.ceil(tiles.length / COLUMNS);
  const pitch = { x: TILE.width + TILE.gap, y: TILE.height + TILE.gap };
  const home = tiles.find((tile) => tile.bug === hero.bug) ?? tiles[0];
  const pulled = PULL_EASE(
    Math.min(1, Math.max(0, (time - PULL_MS[0]) / (PULL_MS[1] - PULL_MS[0]))),
  );
  const near = STAGE.width / TILE.width;
  const far = Math.min(
    (STAGE.width - 120) / (COLUMNS * pitch.x),
    (STAGE.height - 120) / (rows * pitch.y),
  );
  const zoom = near * (far / near) ** pulled;
  const focus = {
    x: home.column * pitch.x + TILE.width / 2,
    y: home.row * pitch.y + TILE.height / 2,
  };
  const middle = { x: (COLUMNS * pitch.x - TILE.gap) / 2, y: (rows * pitch.y - TILE.gap) / 2 };
  const eye = {
    x: focus.x + (middle.x - focus.x) * pulled,
    y: focus.y + (middle.y - focus.y) * pulled,
  };
  const titled = getEased(TITLE_MS[0], TITLE_MS[1], time);
  const counted = getEased(COUNT_MS, COUNT_MS + 500, time);
  const detail = Math.min(1, Math.max(0, (TILE.width * zoom - NEAR_PX) / 70));

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.fillStyle = "#0a0a0a";
  context.fillRect(0, 0, STAGE.width, STAGE.height);
  context.fillStyle = "#ffffff";
  context.globalAlpha = 0.045;
  for (let left = 0; left < STAGE.width; left += 48) context.fillRect(left, 0, 1, STAGE.height);
  for (let top = 0; top < STAGE.height; top += 48) context.fillRect(0, top, STAGE.width, 1);

  if (pulled > 0 && titled < 1) {
    context.setTransform(
      zoom,
      0,
      0,
      zoom,
      STAGE.width / 2 - eye.x * zoom,
      STAGE.height / 2 - eye.y * zoom,
    );
    const wall = (1 - titled) * (1 - 0.6 * counted);
    for (let index = 0; index < tiles.length; index++) {
      const tile = tiles[index];
      const left = tile.column * pitch.x;
      const top = tile.row * pitch.y;
      if (
        Math.abs(left + TILE.width / 2 - eye.x) * zoom > STAGE.width / 2 + TILE.width * zoom ||
        Math.abs(top + TILE.height / 2 - eye.y) * zoom > STAGE.height / 2 + TILE.height * zoom
      )
        continue;
      const shown = tile === home ? getEased(1.2, 2.4, near / zoom) : 1;
      context.globalAlpha = wall * shown;
      context.fillStyle = "#171717";
      context.fillRect(left, top, TILE.width, TILE.height);
      if (detail < 1) {
        const scale = (TILE.width - 64) / 60;
        context.globalAlpha = wall * shown * (1 - detail) * 0.85;
        context.fillStyle = GREEN;
        context.fillRect(
          left + 32,
          top + 70,
          (8 + 52 * Math.min(1, Math.sqrt(tile.bug.additions / 30))) * scale,
          44,
        );
        context.fillStyle = RED;
        context.fillRect(
          left + 32,
          top + 150,
          (8 + 52 * Math.min(1, Math.sqrt(tile.bug.deletions / 30))) * scale,
          44,
        );
      }
      if (detail > 0) {
        context.globalAlpha = wall * shown * detail;
        context.textBaseline = "middle";
        context.textAlign = "left";
        context.fillStyle = MUTED;
        if (tile.logo) {
          context.save();
          context.translate(left + 32, top + 30);
          context.scale(tile.logoScale, tile.logoScale);
          context.fill(tile.logo);
          context.restore();
        }
        context.font = `24px ${fonts.sans}`;
        context.fillText(tile.bug.project, left + (tile.logo ? 70 : 32), top + 44);
        context.fillStyle = INK;
        context.font = `500 30px ${fonts.sans}`;
        for (let line = 0; line < tile.lines.length; line++)
          context.fillText(tile.lines[line], left + 32, top + 100 + line * 38);
        context.font = `22px ${fonts.mono}`;
        context.fillStyle = GREEN;
        context.fillText(`+${tile.bug.additions}`, left + 32, top + TILE.height - 30);
        context.fillStyle = RED;
        context.fillText(`-${tile.bug.deletions}`, left + 110, top + TILE.height - 30);
      }
    }
  }

  const close = 1 - getEased(1.2, 2.4, near / zoom);
  if (close > 0) {
    const shrink = zoom / near;
    context.setTransform(
      shrink,
      0,
      0,
      shrink,
      STAGE.width / 2 + (focus.x - TILE.width / 2 - eye.x) * zoom,
      STAGE.height / 2 + (focus.y - TILE.height / 2 - eye.y) * zoom,
    );
    context.globalAlpha = close;
    context.fillStyle = "#0a0a0a";
    context.fillRect(0, 0, STAGE.width, STAGE.height);
    drawCode(context, hero, fonts, time);
  }

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.textBaseline = "middle";
  context.textAlign = "left";
  context.globalAlpha = 1 - getEased(PULL_MS[0], PULL_MS[0] + 500, time);
  context.fillStyle = INK;
  drawMark(context, 126, 78, 34);
  context.font = `34px ${fonts.serif}`;
  context.fillText("TLA-ts", 174, 97);

  context.textAlign = "center";
  context.globalAlpha = counted * (1 - titled);
  context.fillStyle = INK;
  context.font = `600 260px ${fonts.sans}`;
  context.fillText("1,000+", STAGE.width / 2, 480);
  context.font = `500 60px ${fonts.sans}`;
  context.fillText("bugs found in open source projects", STAGE.width / 2, 680);

  context.globalAlpha = titled;
  context.font = `184px ${fonts.serif}`;
  const word = context.measureText("TLA-ts").width;
  drawMark(context, (STAGE.width - word - 170) / 2, 380, 134);
  context.textAlign = "left";
  context.fillText("TLA-ts", (STAGE.width - word - 170) / 2 + 170, 452);
  context.textAlign = "center";
  context.fillStyle = MUTED;
  context.font = `60px ${fonts.sans}`;
  context.fillText("Formally verified TypeScript", STAGE.width / 2, 640);
};

export const ExplainerBugs = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const bug = featuredBugs.find((listing) => listing.slug === HERO_SLUG);
    if (!canvas || !context || !bug) return;
    const style = getComputedStyle(document.documentElement);
    const fonts = {
      mono: style.getPropertyValue("--font-mono"),
      sans: style.getPropertyValue("--font-sans"),
      serif: style.getPropertyValue("--font-serif"),
    };
    const held = new URLSearchParams(location.search).get("at");
    const startedAt = performance.now();
    let frame = 0;
    let isStopped = false;
    void Promise.all([
      fetch(`${BUGS_ROUTE}/${HERO_SLUG}.json`).then((response): Promise<ContentSection[]> =>
        response.json(),
      ),
      Promise.allSettled([
        document.fonts.load(`24px ${fonts.mono}`),
        document.fonts.load(`500 30px ${fonts.sans}`),
        document.fonts.load(`34px ${fonts.serif}`),
      ]),
    ]).then((loaded) => {
      const hero = getHero(bug, loaded[0]);
      if (!hero || isStopped) return;
      const tiles = createTiles(context, bug, fonts);
      const paint = (now: number) => {
        drawFrame(
          context,
          hero,
          tiles,
          fonts,
          held === null ? (now - startedAt) % LOOP_MS : Number(held),
        );
        canvas.dataset.ready = "";
        if (held === null) frame = requestAnimationFrame(paint);
      };
      frame = requestAnimationFrame(paint);
    });
    return () => {
      isStopped = true;
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-[#0a0a0a]">
      <canvas
        ref={canvasRef}
        width={STAGE.width}
        height={STAGE.height}
        aria-label="TLA-ts finds a rounding bug in Effect, checks the fix, then shows it among every bug it has found in open source projects."
        className="h-auto w-[min(100%,177.778dvh)]"
      />
    </main>
  );
};
