import { IconChevronSm, IconX } from "@pierre/icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "cn";
import { Tooltip } from "@/components/ui/tooltip";
import { PlayPauseIcon } from "./play-pause-icon";
import { VolumeIcon } from "./volume-icon";

const SPEEDS = [1, 1.5, 2, 0.5];
const SEEK_SECONDS = 5;
const TIP_CLASS_NAME =
  "rounded-md bg-black/85 px-2 py-1 text-xs text-white ring-1 ring-white/10 dark:bg-black/85 dark:text-white dark:ring-white/10";

const getClock = (seconds: number) =>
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

interface ControlChipProps {
  label: string;
  isDisabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
  onClick: () => void;
  children: ReactNode;
}

const ControlChip = (props: ControlChipProps) => (
  <Tooltip.Root>
    <Tooltip.Trigger
      closeOnClick={false}
      render={
        <button
          ref={props.ref}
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

interface TourControlsProps {
  voiceRef: RefObject<HTMLAudioElement | null>;
  startTimes: number[];
  step: number;
  isPaused: boolean;
  playRef: Ref<HTMLButtonElement>;
  onToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onClose: () => void;
  className?: string;
}

export const TourControls = (props: TourControlsProps) => {
  const voiceRef = props.voiceRef;
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [aim, setAim] = useState<number>();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const closeOnTouch = (event: globalThis.PointerEvent) => {
      if (
        event.pointerType === "touch" &&
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      )
        setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnTouch);
    return () => document.removeEventListener("pointerdown", closeOnTouch);
  }, [isOpen]);
  useEffect(() => {
    const voice = voiceRef.current;
    if (!voice) return;
    const read = () => {
      setTime(voice.currentTime);
      setDuration(Number.isFinite(voice.duration) ? voice.duration : 0);
    };
    read();
    voice.addEventListener("timeupdate", read);
    voice.addEventListener("durationchange", read);
    return () => {
      voice.removeEventListener("timeupdate", read);
      voice.removeEventListener("durationchange", read);
      voice.playbackRate = 1;
    };
  }, [voiceRef]);
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;
  const seekTo = (seconds: number) => {
    if (duration > 0) props.onSeek(Math.min(duration, Math.max(0, seconds)));
  };

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label="Tour"
      onPointerEnter={(event) => event.pointerType === "mouse" && setIsOpen(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setIsOpen(false)}
      onFocusCapture={(event) => event.target.matches(":focus-visible") && setIsOpen(true)}
      onBlurCapture={(event) =>
        !event.currentTarget.contains(event.relatedTarget) &&
        !event.currentTarget.matches(":hover") &&
        setIsOpen(false)
      }
      onClickCapture={(event) => {
        if (isOpen) return;
        event.stopPropagation();
        setIsOpen(true);
      }}
      className={cn(
        "flex flex-col gap-2.5 rounded-b-[18px] bg-linear-to-t from-card from-40% to-transparent px-3.5 pt-8 pb-3.5",
        props.className,
      )}
    >
      <div className="flex items-center gap-1.5">
        <ControlChip
          ref={props.playRef}
          label={props.isPaused ? "Play" : "Pause"}
          onClick={props.onToggle}
        >
          <PlayPauseIcon isPaused={props.isPaused} />
        </ControlChip>
        <div
          inert={!isOpen}
          className={cn(
            "flex items-center gap-1.5 transition-[opacity,translate] duration-300 ease-out motion-reduce:transition-opacity",
            !isOpen && "pointer-events-none translate-y-1 opacity-0",
          )}
        >
          <ControlChip
            label={isMuted ? "Turn the sound on" : "Turn the sound off"}
            onClick={() => {
              if (voiceRef.current) voiceRef.current.muted = !isMuted;
              setIsMuted(!isMuted);
            }}
          >
            <VolumeIcon isMuted={isMuted} />
          </ControlChip>
        </div>
        <p
          className={cn(
            "font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums transition-[translate] duration-300 ease-out motion-reduce:transition-none",
            !isOpen && "-translate-x-8",
          )}
        >
          {getClock(time)} / {getClock(duration)}
        </p>
        <div
          inert={!isOpen}
          className={cn(
            "ms-auto flex items-center gap-1.5 transition-[opacity,translate] duration-300 ease-out motion-reduce:transition-opacity",
            !isOpen && "pointer-events-none translate-y-1 opacity-0",
          )}
        >
          <ControlChip
            label="Playback speed"
            onClick={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
              if (voiceRef.current) voiceRef.current.playbackRate = next;
              setSpeed(next);
            }}
          >
            <SpeedLabel speed={speed} />
          </ControlChip>
          <ControlChip
            label="Previous step"
            isDisabled={props.step === 0}
            onClick={props.onPrevious}
          >
            <IconChevronSm className="rotate-90" />
          </ControlChip>
          <ControlChip
            label="Next step"
            isDisabled={props.step === props.startTimes.length - 1}
            onClick={props.onNext}
          >
            <IconChevronSm className="-rotate-90" />
          </ControlChip>
          <ControlChip label="Finish the tour" onClick={props.onClose}>
            <IconX />
          </ControlChip>
        </div>
      </div>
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
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(time)}
              aria-valuetext={`${getClock(time)} of ${getClock(duration)}`}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setIsScrubbing(true);
                seekTo(getFraction(event) * duration);
              }}
              onPointerMove={(event) => {
                setAim(getFraction(event));
                if (isScrubbing) seekTo(getFraction(event) * duration);
              }}
              onPointerLeave={() => setAim(undefined)}
              onPointerUp={() => setIsScrubbing(false)}
              onPointerCancel={() => setIsScrubbing(false)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                seekTo(time + (event.key === "ArrowLeft" ? -SEEK_SECONDS : SEEK_SECONDS));
              }}
              className={cn(
                "group/seek -my-2 cursor-crosshair touch-none py-2 outline-none",
                !isOpen && "pointer-events-none",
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
              {duration > 0 &&
                props.startTimes.map(
                  (startTime) =>
                    startTime > 0 && (
                      <div
                        key={startTime}
                        aria-hidden
                        className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-card"
                        style={{ left: `${(startTime / duration) * 100}%` }}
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
          {getClock((aim ?? progress) * duration)}
          <span className="text-white/55"> / {getClock(duration)}</span>
        </Tooltip.Content>
      </Tooltip.Root>
    </div>
  );
};
