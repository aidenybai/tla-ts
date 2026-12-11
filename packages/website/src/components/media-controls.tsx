import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type PointerEvent, type ReactNode, type RefObject, useState } from "react";
import { cn } from "cn";
import { Tooltip } from "@/components/ui/tooltip";
import { VolumeIcon } from "./volume-icon";

const SPEEDS = [1, 1.5, 2, 0.5];
const SEEK_SECONDS = 5;
const TIP_CLASS_NAME =
  "rounded-md bg-black/85 px-2 py-1 text-xs text-white ring-1 ring-white/10 dark:bg-black/85 dark:text-white dark:ring-white/10";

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
  const isReduced = useReducedMotion();
  const rise = isReduced ? 0 : 6;
  const blur = isReduced ? "blur(0px)" : "blur(2px)";
  return (
    <span className="relative inline-grid">
      <span aria-hidden className="invisible whitespace-nowrap">
        {props.speed}×
      </span>
      <AnimatePresence initial={false}>
        <motion.span
          key={props.speed}
          className="absolute inset-0 flex items-center justify-center whitespace-nowrap"
          initial={{ opacity: 0, y: rise, filter: blur }}
          animate={{
            opacity: 1,
            y: 0,
            filter: "blur(0px)",
            transition: { duration: 0.26, ease: [0.23, 1, 0.32, 1] },
          }}
          exit={{
            opacity: 0,
            y: -rise,
            filter: blur,
            transition: { duration: 0.18, ease: [0.4, 0, 0.6, 1] },
          }}
        >
          {props.speed}×
        </motion.span>
      </AnimatePresence>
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
          className="relative isolate inline-flex h-6 min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-md px-1.5 text-xs font-medium text-foreground tabular-nums outline-none select-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:bg-foreground/8 before:backdrop-blur-md before:transition-[background-color,scale] before:duration-200 before:ease-[cubic-bezier(0.23,1,0.32,1)] not-disabled:hover:before:bg-foreground/14 focus-visible:ring-2 focus-visible:ring-foreground/50 disabled:cursor-default disabled:opacity-40 motion-safe:not-disabled:active:before:scale-[0.96] motion-safe:not-disabled:active:before:duration-75 pointer-coarse:h-9 pointer-coarse:min-w-8 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0 [&>span[aria-hidden]]:size-3.5"
        />
      }
    >
      {props.children}
    </Tooltip.Trigger>
    <Tooltip.Content side="top" className={TIP_CLASS_NAME}>
      {props.label}
    </Tooltip.Content>
  </Tooltip.Root>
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

interface MediaSeekBarProps {
  time: number;
  duration: number;
  marks: number[];
  isDisabled: boolean;
  onSeek: (seconds: number) => void;
}

export const MediaSeekBar = (props: MediaSeekBarProps) => {
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [aim, setAim] = useState<number>();
  const progress = props.duration > 0 ? Math.min(1, props.time / props.duration) : 0;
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
            aria-valuetext={`${getClock(props.time)} of ${getClock(props.duration)}`}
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
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              seekTo(props.time + (event.key === "ArrowLeft" ? -SEEK_SECONDS : SEEK_SECONDS));
            }}
            className={cn(
              "group/seek -my-2 cursor-crosshair touch-none py-2 outline-none",
              props.isDisabled && "pointer-events-none",
            )}
          />
        }
      >
        <div className="relative h-[5px]">
          <div
            className={cn(
              "absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-foreground/15 transition-[height,box-shadow] duration-150 ease-out group-hover/seek:h-[5px] group-focus-visible/seek:h-[5px] group-focus-visible/seek:ring-2 group-focus-visible/seek:ring-foreground/50 motion-reduce:transition-none",
              isScrubbing && "h-[5px]",
            )}
          >
            <div
              className="h-full origin-left bg-foreground"
              style={{ transform: `scaleX(${progress})` }}
            />
            {props.duration > 0 &&
              props.marks.map(
                (startTime) =>
                  startTime > 0 && (
                    <div
                      key={startTime}
                      aria-hidden
                      className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-card"
                      style={{ left: `${(startTime / props.duration) * 100}%` }}
                    />
                  ),
              )}
          </div>
          {aim !== undefined && (
            <div
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-3.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground"
              style={{ left: `${aim * 100}%` }}
            />
          )}
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-foreground shadow-sm transition-[scale] duration-150 ease-out group-hover/seek:scale-100 group-focus-visible/seek:scale-100 motion-reduce:transition-none",
              isScrubbing && "scale-100",
            )}
            style={{ left: `${progress * 100}%` }}
          />
        </div>
      </Tooltip.Trigger>
      <Tooltip.Content
        side="bottom"
        className={cn(TIP_CLASS_NAME, "pointer-events-none font-mono tabular-nums")}
      >
        {getClock((aim ?? progress) * props.duration)}
        <span className="text-white/55"> / {getClock(props.duration)}</span>
      </Tooltip.Content>
    </Tooltip.Root>
  );
};
