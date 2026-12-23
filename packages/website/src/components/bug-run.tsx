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

const HINT_METERS = 70;
const TEXT_SHADOW = "[text-shadow:0_0_10px_rgb(10_10_10/0.9),0_0_34px_rgb(10_10_10/0.9)]";

const getBugCount = (count: number) =>
  `${count === 0 ? "no" : count} ${count === 1 ? "bug" : "bugs"}`;

interface ResultsPanelProps {
  results: RunResults;
  onStart: () => void;
}

const ResultsPanel = (props: ResultsPanelProps) => (
  <section
    aria-labelledby="bug-run-results"
    className="absolute inset-0 grid place-items-center p-4 transition-opacity duration-300 ease-(--ease-out) starting:opacity-0"
  >
    <div className="flex max-h-full w-full max-w-[30rem] flex-col gap-5">
      <div className={cn("text-center", TEXT_SHADOW)}>
        <h2 id="bug-run-results" className="font-serif text-4xl text-foreground">
          You found {getBugCount(props.results.bugs.length)}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground tabular-nums">
          You ran {props.results.meters.toLocaleString("en-US")} m. You&rsquo;ve found{" "}
          {props.results.total.toLocaleString("en-US")} of {previews.length.toLocaleString("en-US")}{" "}
          bugs so far.
        </p>
      </div>
      {props.results.bugs.length > 0 && (
        <ul className="min-h-0 overflow-y-auto overscroll-contain rounded-[0.875rem] border bg-background/80 text-sm">
          {props.results.bugs.map((bug) => (
            <li key={bug.slug} className="border-b last:border-b-0">
              <a
                href={`${BUGS_ROUTE}/${bug.slug}`}
                target="_blank"
                className="flex items-center gap-3 px-4 py-2.5 outline-none hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint"
              >
                <ProjectLogo bug={bug} className="h-3.5 w-5 text-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-foreground">{bug.project}</span>
                  <span className="block text-pretty wrap-anywhere text-prose">
                    <TitleText text={bug.title} />
                  </span>
                </span>
                <IconArrowRightShort aria-hidden className="size-3.5 shrink-0 text-faint" />
              </a>
            </li>
          ))}
        </ul>
      )}
      <Button variant="default" size="lg" autoFocus onClick={props.onStart} className="mx-auto">
        Run again
      </Button>
    </div>
  </section>
);

interface BugRunProps {
  onClose: () => void;
}

export const BugRun = (props: BugRunProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const metersRef = useRef<HTMLSpanElement>(null);
  const game = useRef<BugRunGame>(undefined);
  const [caught, setCaught] = useState<BugPreview[]>([]);
  const [results, setResults] = useState<RunResults>();
  const [isHinting, setIsHinting] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [isUnsupported, setIsUnsupported] = useState(false);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const latest = caught.at(-1);

  const createGame = useEffectEvent((canvas: HTMLCanvasElement) =>
    createBugRunGame(canvas, isReduced, {
      onMove: (meters) => {
        if (metersRef.current)
          metersRef.current.textContent = `${meters.toLocaleString("en-US")} m`;
        if (meters > HINT_METERS) setIsHinting(false);
      },
      onCatch: (bug) => setCaught((bugs) => [...bugs, bug]),
      onOver: setResults,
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

  const start = () => {
    setCaught([]);
    setResults(undefined);
    game.current?.start();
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
        if (results && event.repeat) event.preventDefault();
        if (results || event.metaKey || event.ctrlKey) return;
        if (game.current?.input.press(event.code)) event.preventDefault();
      }}
      onKeyUp={(event) => game.current?.input.release(event.code)}
      className="dark fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden bg-background font-sans text-foreground outline-none transition-opacity duration-300 ease-(--ease-out) select-none starting:opacity-0"
    >
      <canvas
        ref={canvasRef}
        tabIndex={-1}
        aria-label="A robot running through a tunnel with bugs in it"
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
        className={cn(
          "pointer-events-none absolute top-0 left-0 p-5 tabular-nums transition-opacity duration-200",
          TEXT_SHADOW,
          results && "opacity-0",
        )}
      >
        <p className="font-serif text-2xl">
          {caught.length} {caught.length === 1 ? "bug" : "bugs"}
        </p>
        <span ref={metersRef} className="text-sm text-muted-foreground" />
      </div>
      <div className="absolute top-0 right-0 z-10 flex gap-1 p-4">
        <Button
          variant="ghost"
          size="icon"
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
          aria-label="Close the game"
          onClick={() => dialogRef.current?.close()}
        >
          <IconX />
        </Button>
      </div>
      <div
        role="status"
        className={cn(
          "pointer-events-none absolute inset-x-0 top-[13%] flex justify-center px-5 text-center",
          TEXT_SHADOW,
        )}
      >
        {latest && !results && (
          <p
            key={latest.slug}
            className="flex max-w-md animate-caught flex-col items-center gap-1.5"
          >
            <span className="flex items-center gap-2.5 font-serif text-3xl italic sm:text-4xl">
              <ProjectLogo bug={latest} className="size-[0.8em]" />
              {latest.project}
            </span>
            <span className="text-balance wrap-anywhere text-prose">
              <TitleText text={latest.title} />
            </span>
          </p>
        )}
      </div>
      <p
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-[9%] px-5 text-center text-balance text-prose transition-opacity duration-500",
          TEXT_SHADOW,
          (!isHinting || results) && "opacity-0",
        )}
      >
        <span className="pointer-coarse:hidden">
          Run with the left and right arrow keys, and jump with space.
        </span>
        <span className="not-pointer-coarse:hidden">
          Drag to run left or right, and tap to jump.
        </span>
        <br />
        You can run up the walls.
      </p>
      {results && <ResultsPanel results={results} onStart={start} />}
    </dialog>
  );
};
