import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const DIST_DIRECTORY = join(PACKAGE_DIRECTORY, "dist");
// The clip is rendered on the machine that builds it and committed, since rendering it takes far
// longer than a deploy should.
const VIDEO_FILE = join(PACKAGE_DIRECTORY, "public/video.mp4");
// A frame is kept as a file once it is taken, so that a render the browser dies under goes on
// from the frame it reached. Delete the directory to render the clip afresh.
const FRAMES_DIRECTORY = join(PACKAGE_DIRECTORY, "node_modules/.cache/explainer-frames");
const FRAMES_PER_SECOND = 30;
const STAGE = { width: 1920, height: 1080 };
const CONTENT_TYPES = new Map([
  [".html", "text/html"],
  [".js", "text/javascript"],
  [".css", "text/css"],
  [".json", "application/json"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".mp3", "audio/mpeg"],
  [".jpg", "image/jpeg"],
  [".wasm", "application/wasm"],
]);

const getFrameFile = (frame: number) =>
  join(FRAMES_DIRECTORY, `${String(frame).padStart(5, "0")}.jpg`);

// The build's own pages, served as the site serves them.
const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const file = join(DIST_DIRECTORY, path === "/video" ? "video.html" : path);
  if (!file.startsWith(DIST_DIRECTORY) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  void readFile(file).then((content) =>
    response
      .writeHead(200, {
        "content-type": CONTENT_TYPES.get(extname(file)) ?? "application/octet-stream",
      })
      .end(content),
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;
mkdirSync(FRAMES_DIRECTORY, { recursive: true });

interface Clip {
  frameCount: number;
  // How many times as fast as its timeline the clip plays.
  rate: number;
}

// Takes every frame not yet on disk.
const takeFrames = async (): Promise<Clip> => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: STAGE });
  await page.goto(`http://127.0.0.1:${port}/video?at=0`);
  const canvas = page.locator("canvas[data-ready]");
  await canvas.waitFor({ state: "attached" });
  await page.locator("[data-tla] [data-line]").first().waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  const loopMs = Number(await canvas.getAttribute("data-loop"));
  const rate = Number(await canvas.getAttribute("data-rate"));
  const frameCount = Math.round((loopMs / rate / 1000) * FRAMES_PER_SECOND);
  const session = await page.context().newCDPSession(page);
  for (let frame = 0; frame < frameCount; frame++) {
    if (existsSync(getFrameFile(frame))) continue;
    await page.evaluate(
      (at) =>
        new Promise<void>((resolve) => {
          history.replaceState(null, "", `?at=${at}`);
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
      Math.round(((frame * 1000) / FRAMES_PER_SECOND) * rate),
    );
    const shot = await session.send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 92,
      optimizeForSpeed: true,
    });
    writeFileSync(getFrameFile(frame), Buffer.from(shot.data, "base64"));
    if (frame % FRAMES_PER_SECOND === 0)
      console.log(`explainer video: frame ${frame} of ${frameCount}`);
  }
  await browser.close();
  return { frameCount, rate };
};

const getClip = async (): Promise<Clip> => {
  try {
    return await takeFrames();
  } catch (error) {
    // Chromium's headless shell has died part of the way through a clip on a busy machine.
    console.warn(`explainer video: starting the browser again after ${String(error)}`);
    return getClip();
  }
};

const clip = await getClip();
server.close();
// The frames are joined with the narration at the speed the clip plays it.
const encoded = spawnSync(
  ffmpeg.path,
  [
    "-y",
    "-loglevel",
    "error",
    "-framerate",
    String(FRAMES_PER_SECOND),
    "-i",
    join(FRAMES_DIRECTORY, "%05d.jpg"),
    "-i",
    join(DIST_DIRECTORY, "explainer-narration.mp3"),
    "-filter_complex",
    `[1:a]atempo=${clip.rate}[narration]`,
    "-map",
    "0:v",
    "-map",
    "[narration]",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-movflags",
    "+faststart",
    "-t",
    String(clip.frameCount / FRAMES_PER_SECOND),
    VIDEO_FILE,
  ],
  { stdio: "inherit" },
);
if (encoded.status !== 0) throw new Error(`ffmpeg exited with ${encoded.status}`);
console.log(`explainer video: ${clip.frameCount} frames written to ${VIDEO_FILE}`);
