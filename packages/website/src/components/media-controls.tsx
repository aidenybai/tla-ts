import { type PointerEvent, type ReactNode, type RefObject, useState } from "react";
import { cn } from "cn";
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

interface RollProps {
  text: string;
  className?: string;
}

const Roll = (props: RollProps) => {
  const motion = useMotion();
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const rise = isReduced ? 0 : 6;
  const blur = isReduced ? "blur(0px)" : "blur(2px)";
  const className = cn("absolute inset-0 truncate", props.className);
  return (
    <span className="relative inline-block max-w-full min-w-0 align-top">
      <span aria-hidden className="invisible block truncate">
        {props.text}
      </span>
      {motion === undefined ? (
        <span className={className}>{props.text}</span>
      ) : (
        <motion.MotionScope>
          <motion.AnimatePresence initial={false}>
            <motion.m.span
              key={props.text}
              className={className}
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
              {props.text}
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
          className="relative inline-flex h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center rounded-md px-1 text-[13px] font-medium text-muted-foreground tabular-nums outline-none select-none transition-[color,scale] duration-200 ease-(--ease-out) not-disabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-faint focus-visible:outline-solid disabled:cursor-default disabled:opacity-40 motion-safe:not-disabled:active:scale-[0.92] pointer-coarse:h-9 pointer-coarse:min-w-8 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:-inset-y-1 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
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
  onToggle: () => void;
}

export const MediaPlayChip = (props: MediaPlayChipProps) => (
  <span className="-ml-1 flex [&>button]:text-foreground">
    <MediaChip label={props.isPaused ? "Play" : "Pause"} onClick={props.onToggle}>
      <PlayPauseIcon isPaused={props.isPaused} />
    </MediaChip>
  </span>
);

interface MediaTitleProps {
  title: string;
  /** The section that the chapter reads. */
  href?: string;
}

export const MediaTitle = (props: MediaTitleProps) => {
  const className = "flex min-w-0 flex-1 text-[13px]/6 font-medium text-foreground";
  if (props.href === undefined)
    return (
      <span className={className}>
        <Roll text={props.title} />
      </span>
    );
  return (
    <span className={className}>
      <a
        href={props.href}
        className="flex min-w-0 rounded-xs transition-colors duration-150 ease-out hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint"
      >
        <Roll text={props.title} />
      </a>
    </span>
  );
};

interface MediaClockProps {
  time: number;
  duration: number;
  /** Shown in place of the time when the recording can't play. */
  failure: string | undefined;
  className?: string;
}

export const MediaClock = (props: MediaClockProps) => {
  const className = cn(
    "text-[13px]/6 whitespace-nowrap text-muted-foreground tabular-nums",
    props.className,
  );
  if (props.failure !== undefined)
    return (
      <p role="status" className={className}>
        {props.failure}
      </p>
    );
  const clock = getClock(props.time);
  return (
    <p aria-hidden className={className}>
      <span className="text-foreground">
        {[...clock].map((character, index) => (
          <Roll key={clock.length - index} text={character} className="overflow-visible" />
        ))}
      </span>
      <span data-total> / {getClock(props.duration)}</span>
    </p>
  );
};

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
      <Roll text={`${speed}×`} className="overflow-visible" />
    </MediaChip>
  );
};

export interface MediaChapter {
  title: string;
  /** The second at which the chapter starts. */
  startsAt: number;
}

export const getChapter = (chapters: MediaChapter[], time: number) =>
  chapters.findLast((chapter) => chapter.startsAt <= time);

interface FillProps {
  fraction: number;
  className: string;
}

const Fill = (props: FillProps) => (
  <div
    className={cn("absolute inset-y-0 left-0", props.className)}
    style={{ width: `${Math.min(1, Math.max(0, props.fraction)) * 100}%` }}
  />
);

interface MediaSeekBarProps {
  time: number;
  duration: number;
  /** How much of the recording has arrived, in seconds. */
  loaded: number;
  /** Playback is waiting for more of the recording. */
  isWaiting?: boolean;
  /** The parts that the bar splits into. The first one starts at 0. */
  chapters: MediaChapter[];
  /** The second under the pointer. */
  aim: number | undefined;
  onAim: (seconds: number | undefined) => void;
  onSeek: (seconds: number) => void;
}

export const MediaSeekBar = (props: MediaSeekBarProps) => {
  const [isScrubbing, setIsScrubbing] = useState(false);
  const progress = props.duration > 0 ? Math.min(1, props.time / props.duration) : 0;
  const chapter = getChapter(props.chapters, props.time);
  const aimed = getChapter(props.chapters, props.aim ?? props.time);
  const seekTo = (seconds: number) => {
    if (props.duration > 0) props.onSeek(Math.min(props.duration, Math.max(0, seconds)));
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    setIsScrubbing(false);
    if (event.pointerType !== "mouse") props.onAim(undefined);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(props.duration)}
      aria-valuenow={Math.round(props.time)}
      aria-valuetext={`${chapter ? `${chapter.title}, ` : ""}${getClock(props.time)} of ${getClock(props.duration)}`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setIsScrubbing(true);
        const seconds = getFraction(event) * props.duration;
        props.onAim(seconds);
        seekTo(seconds);
      }}
      onPointerMove={(event) => {
        const seconds = getFraction(event) * props.duration;
        props.onAim(seconds);
        if (isScrubbing) seekTo(seconds);
      }}
      onPointerLeave={() => props.onAim(undefined)}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const getTarget = SEEK_KEYS.get(event.key);
        if (getTarget === undefined && event.key !== " ") return;
        event.preventDefault();
        if (getTarget) seekTo(getTarget(props.time, props.duration));
      }}
      className="group/seek -my-2.5 cursor-pointer touch-none py-2.5 outline-none pointer-coarse:-mb-[33px] pointer-coarse:pb-[33px]"
    >
      <div
        className={cn(
          "relative h-2 rounded-full forced-color-adjust-none group-focus-visible/seek:outline-2 group-focus-visible/seek:outline-offset-3 group-focus-visible/seek:outline-faint forced-colors:group-focus-visible/seek:outline-[Highlight]",
          props.isWaiting && "motion-safe:animate-pulse",
        )}
      >
        {props.chapters.map((part, index) => {
          const end = props.chapters[index + 1]?.startsAt ?? props.duration;
          const length = end - part.startsAt;
          const isLast = index === props.chapters.length - 1;
          const getPart = (seconds: number) =>
            props.duration > 0 ? (seconds - part.startsAt) / length : 0;
          return (
            <div
              key={part.startsAt}
              className={cn(
                "absolute top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-foreground/15 transition-[height] duration-200 ease-(--ease-out) group-hover/seek:h-[4.5px] group-focus-visible/seek:h-[4.5px] motion-reduce:transition-none forced-colors:bg-[GrayText]",
                part === aimed && props.aim !== undefined && "group-hover/seek:h-[7px]",
                part === aimed && isScrubbing && "h-2 group-hover/seek:h-2",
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
              <Fill fraction={getPart(props.loaded)} className="bg-foreground/13" />
              <Fill fraction={getPart(props.aim ?? 0)} className="bg-foreground/32" />
              <Fill
                fraction={getPart(props.time)}
                className="bg-foreground forced-colors:bg-[Highlight]"
              />
            </div>
          );
        })}
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-1/2 size-[11px] -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-foreground ring-2 ring-card transition-[scale] duration-200 ease-(--ease-out) group-hover/seek:scale-100 group-focus-visible/seek:scale-100 motion-reduce:transition-none forced-colors:bg-[CanvasText]",
            isScrubbing && "scale-125 group-hover/seek:scale-125",
          )}
          style={{ left: `${progress * 100}%` }}
        />
      </div>
    </div>
  );
};

export const getLoaded = (audio: HTMLAudioElement) => {
  const ranges = Array.from({ length: audio.buffered.length }, (_range, index) => index);
  const current = ranges.find(
    (index) =>
      audio.buffered.start(index) <= audio.currentTime &&
      audio.currentTime <= audio.buffered.end(index),
  );
  return current === undefined ? 0 : audio.buffered.end(current);
};
