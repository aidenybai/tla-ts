import { useEffect, useRef } from "react";

const BLUE = "#1834b3";
const RED = "#fa3c10";
const PAPER = "#f6f5ee";
const STEPS = ["A reads 0", "B reads 0", "A writes 1", "B writes 1"];
const PATHS = 89;
const LOOP_SECONDS = 10;
const STILL_SECONDS = 7;

const getSmooth = (value: number) => {
  const progress = Math.min(1, Math.max(0, value));
  return progress * progress * (3 - 2 * progress);
};

const getWave = (position: number, offset: number) =>
  225 *
  (0.37 *
    Math.sin(5.9 * position + 1.85 * offset - 1.5) *
    Math.sin(4.6 * position - 1.12 * offset - 0.33) +
    offset * 0.29 -
    0.05);

const drawFrame = (context: CanvasRenderingContext2D, time: number) => {
  const getProgress = (start: number, end: number) => getSmooth((time - start) / (end - start));
  const spread = getProgress(1.07, 2.11) * (1 - getProgress(3.91, 4.73));
  const reveal = getProgress(2.86, 3.25);
  const fade = getProgress(3.26, 4.26);
  const exit = 1 - getProgress(7.94, 8.34);
  const baseline = 196 + 36 * spread;

  context.setTransform(3, 0, 0, 3, 0, 0);
  context.globalAlpha = 1;
  context.fillStyle = PAPER;
  context.fillRect(0, 0, 640, 360);
  context.textAlign = "center";
  context.textBaseline = "middle";

  const drawText = (
    text: string,
    horizontal: number,
    vertical: number,
    size: number,
    color: string,
    opacity: number,
  ) => {
    context.globalAlpha = opacity;
    context.fillStyle = color;
    context.font = `600 ${size}px Inter, system-ui, sans-serif`;
    context.fillText(text, horizontal, vertical + 6 * (1 - opacity));
  };

  const getHeight = (position: number, offset: number) =>
    baseline + getWave(position, offset) * spread * 0.875;

  const drawPath = (offset: number, color: string, width: number, opacity: number) => {
    if (opacity <= 0) return;
    context.beginPath();
    context.strokeStyle = color;
    context.globalAlpha = opacity;
    context.lineWidth = width;
    for (let horizontal = 0; horizontal <= 640; horizontal += 2)
      context.lineTo(horizontal, getHeight(horizontal / 640, offset));
    context.stroke();
  };

  for (let index = 0; index < PATHS; index++)
    drawPath(index / 44 - 1, BLUE, 0.89, 0.77 * Math.min(spread * 5, 1) * (1 - fade));

  const selected = 7 / 44;
  const opening = 1 - getProgress(1.05, 1.54);
  drawPath(selected, BLUE, 3, opening);
  drawPath(selected, PAPER, 8, reveal * exit);
  drawPath(selected, RED, 3.3, reveal * exit);

  for (let index = 0; index < STEPS.length; index++) {
    const horizontal = 86 + 156 * index;
    const vertical = getHeight(horizontal / 640, selected);
    const focus = getProgress(4.54 + index * 0.49, 4.77 + index * 0.49);
    const visible = opening + getProgress(3.08 + index * 0.075, 3.35 + index * 0.075);
    const radius = visible * exit * (1 + 0.3 * Math.sin(focus * Math.PI));

    const drawCircle = (size: number, fill: string) => {
      context.globalAlpha = 1;
      context.fillStyle = fill;
      context.beginPath();
      context.arc(horizontal, vertical, size * radius, 0, Math.PI * 2);
      context.fill();
    };

    drawCircle(11.4, PAPER);
    drawCircle(8.4, time < 2 ? BLUE : RED);
    if (index < 3) drawCircle(5.1 * (1 - focus), PAPER);
    else drawText(time < 2 ? "✓" : "×", horizontal, vertical, 12, PAPER, visible * exit);
    drawText(STEPS[index], horizontal, index % 2 === 0 ? 154 : 237, 17, RED, focus * exit);
  }

  drawText("Tests passed.", 320, 101, 54, BLUE, 1 - getProgress(0.97, 1.27));
  drawText(
    "What did they miss?",
    320,
    59,
    43,
    BLUE,
    getProgress(1.42, 1.69) * (1 - getProgress(3.37, 3.64)),
  );
  drawText("Two increments.", 320, 66, 46, BLUE, getProgress(4.22, 4.58) * exit);
  drawText("count = 1", 320, 297, 40, RED, getProgress(6.32, 6.68) * exit);
  drawText("tla-ts", 320, 151, 92, BLUE, getProgress(8.26, 8.61));
  drawText("Check TLA+ models in TypeScript.", 320, 246, 23, BLUE, getProgress(8.43, 8.85));
};

export const ExplainerPaths = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const startedAt = performance.now();
    let frame = 0;
    const paint = (now: number) => {
      drawFrame(
        context,
        motion.matches ? STILL_SECONDS : ((now - startedAt) / 1000) % LOOP_SECONDS,
      );
      if (!motion.matches) frame = requestAnimationFrame(paint);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      paint(performance.now());
    };
    restart();
    motion.addEventListener("change", restart);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", restart);
    };
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-[#f6f5ee]">
      <canvas
        ref={canvasRef}
        width={1920}
        height={1080}
        aria-label="Two concurrent increments both read zero and write one, losing an update."
        className="h-auto w-[min(100%,177.778dvh)]"
      />
    </main>
  );
};
