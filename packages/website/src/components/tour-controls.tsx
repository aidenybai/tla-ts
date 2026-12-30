import { IconChevronSm, IconX } from "@pierre/icons";
import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import {
  getChapter,
  getLoaded,
  type MediaChapter,
  MediaChip,
  MediaClock,
  MediaMuteChip,
  MediaPlayChip,
  MediaSeekBar,
  MediaSpeedChip,
  MediaTitle,
} from "./media-controls";

interface TourControlsProps {
  voiceRef: RefObject<HTMLAudioElement | null>;
  chapters: MediaChapter[];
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
  const [loaded, setLoaded] = useState(0);
  const [aim, setAim] = useState<number>();
  const [hasFailed, setHasFailed] = useState(false);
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
      setLoaded(getLoaded(voice));
      setHasFailed(voice.error !== null);
    };
    read();
    voice.addEventListener("timeupdate", read);
    voice.addEventListener("durationchange", read);
    voice.addEventListener("progress", read);
    voice.addEventListener("error", read);
    voice.addEventListener("loadstart", read);
    return () => {
      voice.removeEventListener("timeupdate", read);
      voice.removeEventListener("durationchange", read);
      voice.removeEventListener("progress", read);
      voice.removeEventListener("error", read);
      voice.removeEventListener("loadstart", read);
      voice.playbackRate = 1;
      voice.muted = false;
    };
  }, [voiceRef]);

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label="Playback"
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
        "flex flex-col gap-2 rounded-b-[18px] bg-linear-to-t from-card from-75% to-transparent px-3.5 pt-8 pb-3.5",
        props.className,
      )}
    >
      <div className="flex items-center gap-1.5 pointer-coarse:gap-3">
        <MediaPlayChip isPaused={props.isPaused} onToggle={props.onToggle} />
        <MediaTitle title={(getChapter(props.chapters, aim ?? time) ?? props.chapters[0]).title} />
        <div
          inert={!isOpen}
          className={cn(
            "flex items-center pointer-coarse:gap-3 transition-[opacity,translate] duration-300 ease-out motion-reduce:transition-opacity",
            !isOpen && "pointer-events-none translate-y-1 opacity-0",
          )}
        >
          <MediaMuteChip audioRef={voiceRef} />
          <MediaSpeedChip audioRef={voiceRef} />
          <MediaChip label="Previous step" isDisabled={props.step === 0} onClick={props.onPrevious}>
            <IconChevronSm className="rotate-90" />
          </MediaChip>
          <MediaChip
            label="Next step"
            isDisabled={props.step === props.chapters.length - 1}
            onClick={props.onNext}
          >
            <IconChevronSm className="-rotate-90" />
          </MediaChip>
          <MediaChip label="Finish the tour" onClick={props.onClose}>
            <IconX />
          </MediaChip>
        </div>
        <MediaClock
          time={aim ?? time}
          duration={duration}
          failure={hasFailed ? "The narration didn’t load" : undefined}
          className="max-[23rem]:sr-only [&_[data-total]]:max-[30rem]:sr-only"
        />
      </div>
      <MediaSeekBar
        time={time}
        duration={duration}
        loaded={loaded}
        chapters={props.chapters}
        aim={aim}
        onAim={setAim}
        onSeek={(seconds) => {
          setTime(seconds);
          props.onSeek(seconds);
        }}
      />
    </div>
  );
};
