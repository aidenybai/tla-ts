import { IconChevronSm, IconX } from "@pierre/icons";
import {
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useState,
} from "react";
import { cn } from "cn";
import { Tooltip } from "@/components/ui/tooltip";
import { PlayPauseIcon } from "./play-pause-icon";
import { VolumeIcon } from "./volume-icon";

const SPEEDS = [1, 1.5, 2, 0.5];
const SEEK_SECONDS = 5;

const getClock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const getFraction = (event: PointerEvent<HTMLDivElement>) => {
  const box = event.currentTarget.getBoundingClientRect();
  return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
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
          className="relative inline-flex h-7 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-md bg-white/12 px-2 text-[0.8125rem] font-medium text-white tabular-nums outline-none transition-[background-color,scale] duration-200 ease-(--ease-out) select-none not-disabled:hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-default disabled:opacity-40 motion-safe:not-disabled:active:scale-[0.96] pointer-coarse:h-9 pointer-coarse:min-w-9 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
        />
      }
    >
      {props.children}
    </Tooltip.Trigger>
    <Tooltip.Content side="top">{props.label}</Tooltip.Content>
  </Tooltip.Root>
);

interface TourControlsProps {
  voiceRef: RefObject<HTMLAudioElement | null>;
  startTimes: number[];
  step: number;
  isPaused: boolean;
  nextRef: Ref<HTMLButtonElement>;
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
      role="group"
      aria-label="Tour"
      className={cn(
        "flex flex-col gap-2.5 rounded-xl bg-black/80 p-2.5 pb-3 shadow-md ring-1 ring-white/10 backdrop-blur-md",
        props.className,
      )}
    >
      <div className="flex items-center gap-1.5">
        <ControlChip label={props.isPaused ? "Play" : "Pause"} onClick={props.onToggle}>
          <PlayPauseIcon isPaused={props.isPaused} />
        </ControlChip>
        <ControlChip
          label={isMuted ? "Turn the sound on" : "Turn the sound off"}
          onClick={() => {
            if (voiceRef.current) voiceRef.current.muted = !isMuted;
            setIsMuted(!isMuted);
          }}
        >
          <VolumeIcon isMuted={isMuted} />
        </ControlChip>
        <p className="ms-1.5 font-mono text-[0.8125rem] whitespace-nowrap text-white/80 tabular-nums max-sm:hidden">
          {getClock(time)} / {getClock(duration)}
        </p>
        <div className="ms-auto flex items-center gap-1.5">
          <ControlChip
            label="Playback speed"
            onClick={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
              if (voiceRef.current) voiceRef.current.playbackRate = next;
              setSpeed(next);
            }}
          >
            {speed}×
          </ControlChip>
          <ControlChip
            label="Previous step"
            isDisabled={props.step === 0}
            onClick={props.onPrevious}
          >
            <IconChevronSm className="rotate-90" />
          </ControlChip>
          <ControlChip
            ref={props.nextRef}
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
              className="group/seek -my-2 cursor-crosshair touch-none py-2 outline-none"
            />
          }
        >
          <div className="relative h-[5px]">
            <div
              className={cn(
                "absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-white/25 transition-[height,box-shadow] duration-150 ease-out group-hover/seek:h-[5px] group-focus-visible/seek:h-[5px] group-focus-visible/seek:ring-2 group-focus-visible/seek:ring-white/70 motion-reduce:transition-none",
                isScrubbing && "h-[5px]",
              )}
            >
              <div
                className="h-full origin-left bg-white"
                style={{ transform: `scaleX(${progress})` }}
              />
              {duration > 0 &&
                props.startTimes.map(
                  (startTime) =>
                    startTime > 0 && (
                      <div
                        key={startTime}
                        aria-hidden
                        className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-black/70"
                        style={{ left: `${(startTime / duration) * 100}%` }}
                      />
                    ),
                )}
            </div>
            {aim !== undefined && (
              <div
                aria-hidden
                className="pointer-events-none absolute top-1/2 h-3.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
                style={{ left: `${aim * 100}%` }}
              />
            )}
            <div
              aria-hidden
              className={cn(
                "pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow-sm transition-[scale] duration-150 ease-out group-hover/seek:scale-100 group-focus-visible/seek:scale-100 motion-reduce:transition-none",
                isScrubbing && "scale-100",
              )}
              style={{ left: `${progress * 100}%` }}
            />
          </div>
        </Tooltip.Trigger>
        <Tooltip.Content side="top" className="pointer-events-none font-mono tabular-nums">
          {getClock((aim ?? progress) * duration)} / {getClock(duration)}
        </Tooltip.Content>
      </Tooltip.Root>
    </div>
  );
};
