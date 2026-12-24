import { type PointerEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { IconArrowRightShort, IconX } from "@pierre/icons";
import { cn } from "cn";
import { previews } from "virtual:bug-map";
import { ProjectLogo } from "@/components/found-bugs";
import { Button } from "@/components/ui/button";
import { TitleText } from "@/components/ui/title-text";
import { VolumeIcon } from "@/components/volume-icon";
import { useMediaQuery } from "@/hooks/use-media-query";
import { type BugRunGame, createBugRunGame, type RunResults } from "@/lib/bug-run-game";
import type { BugPreview } from "@/lib/site-data";
import { BUGS_ROUTE } from "@/router";

const HINT_ROWS = 60;
const COMBO_SECONDS = 5;
const RESTART_DELAY_MS = 600;
const TEXT_SHADOW = "[text-shadow:0_1px_2px_rgb(0_0_0/0.45),0_2px_14px_rgb(0_0_0/0.45)]";
const NUMBERS = new Intl.NumberFormat("en-US");

const getBugCount = (count: number) =>
  `${count === 0 ? "No" : NUMBERS.format(count)} ${count === 1 ? "bug" : "bugs"} caught`;

interface Catch {
  bug: BugPreview;
  points: number;
  isBig: boolean;
  order: number;
}

interface ResultsPanelProps {
  results: RunResults;
  onRestart: () => void;
}

const ResultsPanel = (props: ResultsPanelProps) => {
  const results = props.results;
  return (
    <section
      aria-labelledby="bug-run-results"
      className="absolute inset-0 grid animate-result place-items-center p-4"
    >
      <div className="flex max-h-full w-full max-w-[27rem] flex-col items-center gap-5 text-white">
        <div className={cn("text-center", TEXT_SHADOW)}>
          <p className="text-sm font-medium text-white/85">
            {results.isBest ? "New best score" : `Best ${NUMBERS.format(results.best)}`}
          </p>
          <h2
            id="bug-run-results"
            className="mt-1 font-serif text-7xl leading-none tracking-tight tabular-nums sm:text-8xl"
          >
            {NUMBERS.format(results.score)}
          </h2>
          <p className="mt-3 text-base font-medium tabular-nums">
            {getBugCount(results.bugs.length)}, level {results.level}
          </p>
        </div>
        <Button
          variant="default"
          size="lg"
          autoFocus
          onClick={props.onRestart}
          className="h-10 px-5"
        >
          Run again
        </Button>
        {results.bugs.length > 0 && (
          <div className="flex min-h-0 w-full flex-col gap-2">
            <ul className="min-h-0 overflow-y-auto overscroll-contain rounded-lg border border-white/15 bg-[#0a0a0a]/90 text-sm">
              {results.bugs.map((bug, position) => (
                <li
                  key={`${bug.slug}-${position}`}
                  className="border-b border-white/10 last:border-b-0"
                >
                  <a
                    href={`${BUGS_ROUTE}/${bug.slug}`}
                    target="_blank"
                    className="flex items-center gap-3 px-4 py-2.5 outline-none hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
                  >
                    <ProjectLogo bug={bug} className="h-4 w-5" />
                    <span className="min-w-0 flex-1">
                      <span className="font-serif italic">{bug.project}</span>
                      <span className="block text-pretty wrap-anywhere text-white/75">
                        <TitleText text={bug.title} />
                      </span>
                    </span>
                    <IconArrowRightShort aria-hidden className="size-4 shrink-0 text-white/60" />
                  </a>
                </li>
              ))}
            </ul>
            <p className={cn("text-center text-xs text-white/80 tabular-nums", TEXT_SHADOW)}>
              You&rsquo;ve found {NUMBERS.format(results.total)} of{" "}
              {NUMBERS.format(previews.length)} real bugs.
            </p>
          </div>
        )}
      </div>
    </section>
  );
};

interface BugRunProps {
  onClose: () => void;
}

export const BugRun = (props: BugRunProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scoreRef = useRef<HTMLParagraphElement>(null);
  const comboRef = useRef<HTMLDivElement>(null);
  const comboBarRef = useRef<HTMLSpanElement>(null);
  const game = useRef<BugRunGame>(undefined);
  const endedAt = useRef(0);
  const [latest, setLatest] = useState<Catch>();
  const [combo, setCombo] = useState(1);
  const [level, setLevel] = useState(1);
  const [results, setResults] = useState<RunResults>();
  const [isHinting, setIsHinting] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [isUnsupported, setIsUnsupported] = useState(false);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");

  const createGame = useEffectEvent((canvas: HTMLCanvasElement) =>
    createBugRunGame(canvas, isReduced, {
      onFrame: (run) => {
        if (scoreRef.current) scoreRef.current.textContent = NUMBERS.format(Math.floor(run.score));
        if (comboRef.current)
          comboRef.current.style.opacity = run.combo > 1 && run.comboLeft > 0 ? "1" : "0";
        if (comboBarRef.current)
          comboBarRef.current.style.transform = `scaleX(${run.comboLeft / COMBO_SECONDS})`;
        setCombo(run.combo);
        if (run.distance > HINT_ROWS) setIsHinting(false);
      },
      onCatch: (bug, points, isBig) =>
        setLatest((previous) => ({ bug, points, isBig, order: (previous?.order ?? 0) + 1 })),
      onLevel: setLevel,
      onOver: (ended) => {
        endedAt.current = performance.now();
        setResults(ended);
      },
    }),
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    dialogRef.current?.showModal();
    document.documentElement.classList.add("overflow-hidden");
    const created = createGame(canvas);
    game.current = created;
    setIsUnsupported(!created);
    const clear = () => created?.input.clear();
    addEventListener("blur", clear);
    return () => {
      removeEventListener("blur", clear);
      document.documentElement.classList.remove("overflow-hidden");
      created?.dispose();
    };
  }, []);

  const restart = () => {
    setLatest(undefined);
    setResults(undefined);
    setLevel(1);
    game.current?.restart();
    canvasRef.current?.focus();
  };

  const getTouch = (event: PointerEvent) => ({
    id: event.pointerId,
    left: event.clientX,
    top: event.clientY,
    time: event.timeStamp,
  });

  return (
    <dialog
      ref={dialogRef}
      aria-label="Bug run"
      onClose={props.onClose}
      onKeyDown={(event) => {
        game.current?.resumeSound();
        if (results && event.timeStamp - endedAt.current < RESTART_DELAY_MS) event.preventDefault();
        if (results || event.metaKey || event.ctrlKey) return;
        if (game.current?.input.press(event.code)) event.preventDefault();
      }}
      onKeyUp={(event) => game.current?.input.release(event.code)}
      className="dark fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden bg-background font-sans text-foreground outline-none transition-opacity duration-300 ease-(--ease-out) select-none starting:opacity-0"
    >
      <canvas
        ref={canvasRef}
        tabIndex={-1}
        aria-label="A robot running through a tunnel and catching bugs"
        className="block size-full touch-none outline-none"
        onPointerDown={(event) => {
          game.current?.resumeSound();
          event.currentTarget.setPointerCapture(event.pointerId);
          game.current?.input.startTouch(getTouch(event));
        }}
        onPointerMove={(event) => game.current?.input.moveTouch(getTouch(event))}
        onLostPointerCapture={(event) => game.current?.input.endTouch(getTouch(event))}
      />
      {isUnsupported && (
        <p className="absolute inset-0 grid place-items-center p-4 text-center text-muted-foreground">
          The game needs WebGL 2, which this browser doesn&rsquo;t have.
        </p>
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-52 bg-linear-to-b from-black/75 to-transparent"
      />
      <div
        className={cn(
          "pointer-events-none absolute top-0 left-0 p-5 text-white transition-opacity duration-200 sm:p-7",
          TEXT_SHADOW,
          results && "opacity-0",
        )}
      >
        <p
          ref={scoreRef}
          className="font-serif text-5xl leading-none tracking-tight tabular-nums sm:text-6xl"
        />
        <p className="mt-2 text-sm font-medium text-white/85">Level {level}</p>
        <div ref={comboRef} className="mt-3 w-24 opacity-0">
          <p
            key={combo}
            className="origin-left animate-pop font-serif text-3xl leading-none tabular-nums"
          >
            {combo}×
          </p>
          <span className="mt-2 block h-1 overflow-hidden rounded-full bg-black/30">
            <span
              ref={comboBarRef}
              className="block h-full origin-left rounded-full bg-[#c81e14]"
            />
          </span>
        </div>
      </div>
      {level > 1 && !results && (
        <p
          key={level}
          className={cn(
            "pointer-events-none absolute inset-x-0 top-[24%] animate-caught text-center font-serif text-6xl tracking-tight text-white sm:text-8xl",
            TEXT_SHADOW,
          )}
        >
          Level {level}
        </p>
      )}
      <div className="absolute top-0 right-0 z-10 flex gap-1 p-4">
        <Button
          variant="ghost"
          size="icon"
          className="text-white hover:text-white hover:before:bg-black/25"
          aria-label={isMuted ? "Turn sound on" : "Turn sound off"}
          onClick={() => {
            game.current?.setMuted(!isMuted);
            setIsMuted(!isMuted);
          }}
        >
          <VolumeIcon isMuted={isMuted} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="text-white hover:text-white hover:before:bg-black/25"
          aria-label="Close the game"
          onClick={() => dialogRef.current?.close()}
        >
          <IconX />
        </Button>
      </div>
      {latest && !results && (
        <p
          key={`points-${latest.order}`}
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 top-[46%] animate-points text-center font-serif tabular-nums text-white",
            latest.isBig ? "text-6xl" : "text-4xl",
            TEXT_SHADOW,
          )}
        >
          +{latest.points}
        </p>
      )}
      <div
        role="status"
        className="pointer-events-none absolute inset-x-4 bottom-5 flex justify-center sm:inset-x-7 sm:bottom-7 sm:justify-start"
      >
        {latest && !results && (
          <p
            key={latest.order}
            className="flex w-full max-w-sm animate-card items-center gap-3 rounded-lg border border-white/15 bg-[#0a0a0a]/90 px-3.5 py-3 text-white"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-[#c81e14]">
              <ProjectLogo bug={latest.bug} className="size-5" />
            </span>
            <span className="min-w-0 text-sm">
              <span className="block truncate font-serif italic">{latest.bug.project}</span>
              <span className="line-clamp-2 text-pretty wrap-anywhere text-white/80">
                <TitleText text={latest.bug.title} />
              </span>
            </span>
          </p>
        )}
      </div>
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-[19%] flex justify-center px-5 transition-opacity duration-500 sm:top-[12%]",
          (!isHinting || results) && "opacity-0",
        )}
      >
        <p className="rounded-lg border border-white/15 bg-[#0a0a0a]/90 px-4 py-2.5 text-center text-sm text-white">
          <span className="pointer-coarse:hidden">Arrow keys to run, space to jump</span>
          <span className="not-pointer-coarse:hidden">Drag to run, tap to jump</span>
          <br />
          The walls are floors too
        </p>
      </div>
      {results && <ResultsPanel results={results} onRestart={restart} />}
    </dialog>
  );
};
