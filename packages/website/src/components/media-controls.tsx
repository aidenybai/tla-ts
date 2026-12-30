import { type PointerEvent, type ReactNode, type RefObject, useState } from "react";
import { cn } from "cn";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useMotion } from "@/hooks/use-motion";
import { PlayPauseIcon } from "./play-pause-icon";
import { VolumeIcon } from "./volume-icon";

const SPEEDS = [1, 1.5, 2, 0.5];
const SEEK_SECONDS = 5;
const PAGE_FRACTION = 0.1;
const CHAPTER_GAP_PX = 2;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const EASE_EXIT = [0.4, 0, 0.6, 1] as const;
const SPEED_CLASS = "absolute inset-0 flex items-center justify-center whitespace-nowrap";
const SEEK_KEYS = new Map<string, (time: number, duration: number) => number>([
  ["ArrowLeft", (time) => time - SEEK_SECONDS],
  ["ArrowDown", (time) => time - SEEK_SECONDS],
  ["ArrowRight", (time) => time + SEEK_SECONDS],
  ["ArrowUp", (time) => time + SEEK_SECONDS],
  ["PageDown", (time, duration) => time - duration * PAGE_FRACTION],
  ["PageUp", (time, duration) => time + duration * PAGE_FRACTION],
  ["Home", () => 0],
  ["End", (_time, duration) => duration],
]);

export const getClock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const getFraction = (event: PointerEvent<HTMLDivElement>) => {
  const box = event.currentTarget.getBoundingClientRect();
  return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
};

interface SpeedLabelProps {
  speed: number;
}

const SpeedLabel = (props: SpeedLabelProps) => {
  const motion = useMotion();
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const rise = isReduced ? 0 : 6;
  const blur = isReduced ? "blur(0px)" : "blur(2px)";
  return (
    <span className="relative inline-grid">
      <span aria-hidden className="invisible whitespace-nowrap">
        {props.speed}×
      </span>
      {motion === undefined ? (
        <span className={SPEED_CLASS}>{props.speed}×</span>
      ) : (
        <motion.MotionScope>
          <motion.AnimatePresence initial={false}>
            <motion.m.span
              key={props.speed}
              className={SPEED_CLASS}
              initial={{ opacity: 0, y: rise, filter: blur }}
              animate={{
                opacity: 1,
                y: 0,
                filter: "blur(0px)",
                transition: { duration: 0.26, ease: EASE_OUT },
              }}
              exit={{
                opacity: 0,
                y: -rise,
                filter: blur,
                transition: { duration: 0.18, ease: EASE_EXIT },
              }}
            >
              {props.speed}×
            </motion.m.span>
          </motion.AnimatePresence>
        </motion.MotionScope>
      )}
    </span>
  );
};

interface MediaChipProps {
  label: string;
  isDisabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

export const MediaChip = (props: MediaChipProps) => (
  <Tooltip.Root>
    <Tooltip.Trigger
      closeOnClick={false}
      render={
        <button
          type="button"
          aria-label={props.label}
          disabled={props.isDisabled}
          onClick={props.onClick}
          className="relative isolate inline-flex h-6 min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-md px-1.5 text-xs font-medium text-foreground tabular-nums outline-none select-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:bg-foreground/8 before:backdrop-blur-md before:transition-[background-color,scale] before:duration-200 before:ease-(--ease-out) not-disabled:hover:before:bg-foreground/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint focus-visible:outline-solid disabled:cursor-default disabled:opacity-40 motion-safe:not-disabled:active:before:scale-[0.96] motion-safe:not-disabled:active:before:duration-75 pointer-coarse:h-9 pointer-coarse:min-w-8 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:-inset-y-1 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0 [&>span[aria-hidden]]:size-3.5"
        />
      }
    >
      {props.children}
    </Tooltip.Trigger>
    <Tooltip.Content side="top">{props.label}</Tooltip.Content>
  </Tooltip.Root>
);

interface MediaPlayChipProps {
  isPaused: boolean;
  /** Playback is waiting for more of the recording. */
  isWaiting: boolean;
  onToggle: () => void;
}

export const MediaPlayChip = (props: MediaPlayChipProps) => (
  <MediaChip label={props.isPaused ? "Play" : "Pause"} onClick={props.onToggle}>
    {props.isWaiting && !props.isPaused ? <Spinner /> : <PlayPauseIcon isPaused={props.isPaused} />}
  </MediaChip>
);

interface MediaClockProps {
  time: number;
  duration: number;
  /** Shown in place of the time when the recording can't play. */
  failure: string | undefined;
  className?: string;
}

export const MediaClock = (props: MediaClockProps) => (
  <p
    role={props.failure === undefined ? undefined : "status"}
    className={cn(
      "font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums",
      props.className,
    )}
  >
    {props.failure ?? (
      <>
        {getClock(props.time)}
        <span> / {getClock(props.duration)}</span>
      </>
    )}
  </p>
);

interface MediaToggleProps {
  audioRef: RefObject<HTMLAudioElement | null>;
}

export const MediaMuteChip = (props: MediaToggleProps) => {
  const [isMuted, setIsMuted] = useState(false);
  return (
    <MediaChip
      label={isMuted ? "Turn the sound on" : "Turn the sound off"}
      onClick={() => {
        if (props.audioRef.current) props.audioRef.current.muted = !isMuted;
        setIsMuted(!isMuted);
      }}
    >
      <VolumeIcon isMuted={isMuted} />
    </MediaChip>
  );
};

export const MediaSpeedChip = (props: MediaToggleProps) => {
  const [speed, setSpeed] = useState(1);
  return (
    <MediaChip
      label="Playback speed"
      onClick={() => {
        const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
        if (props.audioRef.current) props.audioRef.current.playbackRate = next;
        setSpeed(next);
      }}
    >
      <SpeedLabel speed={speed} />
    </MediaChip>
  );
};

export interface MediaChapter {
  title?: string;
  /** The second at which the chapter starts. */
  startsAt: number;
}

export const getChapter = (chapters: MediaChapter[], time: number) =>
  chapters.findLast((chapter) => chapter.startsAt <= time);

interface MediaSeekBarProps {
  time: number;
  duration: number;
  /** The parts that the bar splits into. The first one starts at 0. */
  chapters: MediaChapter[];
  onSeek: (seconds: number) => void;
}

export const MediaSeekBar = (props: MediaSeekBarProps) => {
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [aim, setAim] = useState<number>();
  const progress = props.duration > 0 ? Math.min(1, props.time / props.duration) : 0;
  const chapter = getChapter(props.chapters, props.time);
  const aimed = getChapter(props.chapters, (aim ?? progress) * props.duration);
  const seekTo = (seconds: number) => {
    if (props.duration > 0) props.onSeek(Math.min(props.duration, Math.max(0, seconds)));
  };
  return (
    <Tooltip.Root trackCursorAxis="x">
      <Tooltip.Trigger
        closeDelay={0}
        closeOnClick={false}
        render={
          <div
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(props.duration)}
            aria-valuenow={Math.round(props.time)}
            aria-valuetext={`${chapter?.title ? `${chapter.title}, ` : ""}${getClock(props.time)} of ${getClock(props.duration)}`}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setIsScrubbing(true);
              seekTo(getFraction(event) * props.duration);
            }}
            onPointerMove={(event) => {
              setAim(getFraction(event));
              if (isScrubbing) seekTo(getFraction(event) * props.duration);
            }}
            onPointerLeave={() => setAim(undefined)}
            onPointerUp={() => setIsScrubbing(false)}
            onPointerCancel={() => setIsScrubbing(false)}
            onKeyDown={(event) => {
              if (event.metaKey || event.ctrlKey || event.altKey) return;
              const getTarget = SEEK_KEYS.get(event.key);
              if (getTarget === undefined && event.key !== " ") return;
              event.preventDefault();
              if (getTarget) seekTo(getTarget(props.time, props.duration));
            }}
            className="group/seek -my-2 cursor-crosshair touch-none py-2 outline-none pointer-coarse:-mt-1.5 pointer-coarse:-mb-[33px] pointer-coarse:pt-1.5 pointer-coarse:pb-[33px]"
          />
        }
      >
        <div className="relative h-[5px]">
          <div className="absolute inset-0 rounded-full forced-color-adjust-none group-focus-visible/seek:outline-2 group-focus-visible/seek:outline-offset-4 group-focus-visible/seek:outline-faint forced-colors:group-focus-visible/seek:outline-[Highlight]">
            {props.chapters.map((part, index) => {
              const end = props.chapters[index + 1]?.startsAt ?? props.duration;
              const length = end - part.startsAt;
              const played = Math.min(1, Math.max(0, (props.time - part.startsAt) / length));
              const isLast = index === props.chapters.length - 1;
              return (
                <div
                  key={part.startsAt}
                  className={cn(
                    "absolute inset-y-0 scale-y-60 overflow-hidden rounded-full bg-foreground/15 transition-[scale] duration-150 ease-out group-hover/seek:scale-y-100 group-focus-visible/seek:scale-y-100 motion-reduce:transition-none forced-colors:bg-[GrayText]",
                    isScrubbing && "scale-y-100",
                    aim !== undefined && part === aimed && "group-hover/seek:scale-y-180",
                  )}
                  style={
                    props.duration > 0
                      ? {
                          left: `${(part.startsAt / props.duration) * 100}%`,
                          width: `calc(${(length / props.duration) * 100}% - ${isLast ? 0 : CHAPTER_GAP_PX}px)`,
                        }
                      : { width: index === 0 ? "100%" : 0 }
                  }
                >
                  <div
                    className="h-full origin-left bg-foreground forced-colors:bg-[Highlight]"
                    style={{ transform: `scaleX(${props.duration > 0 ? played : 0})` }}
                  />
                </div>
              );
            })}
          </div>
          {aim !== undefined && (
            <div
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-3.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground forced-color-adjust-none forced-colors:bg-[CanvasText]"
              style={{ left: `${aim * 100}%` }}
            />
          )}
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-foreground shadow-sm transition-[scale] duration-150 ease-out forced-color-adjust-none group-hover/seek:scale-100 group-focus-visible/seek:scale-100 motion-reduce:transition-none forced-colors:bg-[CanvasText]",
              isScrubbing && "scale-100",
            )}
            style={{ left: `${progress * 100}%` }}
          />
        </div>
      </Tooltip.Trigger>
      <Tooltip.Content side="bottom" className="pointer-events-none font-mono tabular-nums">
        {aimed?.title && <span className="font-sans">{aimed.title}</span>}
        {getClock((aim ?? progress) * props.duration)}
        <span className="opacity-55"> / {getClock(props.duration)}</span>
      </Tooltip.Content>
    </Tooltip.Root>
  );
};
