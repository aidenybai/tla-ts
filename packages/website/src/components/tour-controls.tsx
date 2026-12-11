import { IconChevronSm, IconX } from "@pierre/icons";
import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { getClock, MediaChip, MediaMuteChip, MediaSeekBar, MediaSpeedChip } from "./media-controls";
import { PlayPauseIcon } from "./play-pause-icon";

interface TourControlsProps {
  voiceRef: RefObject<HTMLAudioElement | null>;
  startTimes: number[];
  step: number;
  isPaused: boolean;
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
        "flex flex-col gap-2.5 rounded-b-[18px] bg-linear-to-t from-card from-75% to-transparent px-3.5 pt-8 pb-3.5",
        props.className,
      )}
    >
      <div className="flex items-center gap-1.5">
        <MediaChip label={props.isPaused ? "Play" : "Pause"} onClick={props.onToggle}>
          <PlayPauseIcon isPaused={props.isPaused} />
        </MediaChip>
        <div
          inert={!isOpen}
          className={cn(
            "flex items-center gap-1.5 transition-[opacity,translate] duration-300 ease-out motion-reduce:transition-opacity",
            !isOpen && "pointer-events-none translate-y-1 opacity-0",
          )}
        >
          <MediaMuteChip audioRef={voiceRef} />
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
          <MediaSpeedChip audioRef={voiceRef} />
          <MediaChip label="Previous step" isDisabled={props.step === 0} onClick={props.onPrevious}>
            <IconChevronSm className="rotate-90" />
          </MediaChip>
          <MediaChip
            label="Next step"
            isDisabled={props.step === props.startTimes.length - 1}
            onClick={props.onNext}
          >
            <IconChevronSm className="-rotate-90" />
          </MediaChip>
          <MediaChip label="Finish the tour" onClick={props.onClose}>
            <IconX />
          </MediaChip>
        </div>
      </div>
      <MediaSeekBar
        time={time}
        duration={duration}
        marks={props.startTimes}
        isDisabled={!isOpen}
        onSeek={props.onSeek}
      />
    </div>
  );
};
