import { cn } from "cn";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  MediaClock,
  MediaMuteChip,
  MediaPlayChip,
  MediaSeekBar,
} from "@/components/media-controls";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { EssayPage } from "./cyber-essay-page";
import { DURATION, NARRATION_SECONDS } from "./cyber-timeline";

const STAGE = { width: 1920, height: 1080 };
const AUDIO_DRIFT_SECONDS = 0.25;

interface Playback {
  startedAt: number | undefined;
  from: number;
}

const subscribeToResize = (onChange: () => void) => {
  addEventListener("resize", onChange);
  return () => removeEventListener("resize", onChange);
};

const getPlaybackTime = (playback: Playback, now: number) =>
  playback.startedAt === undefined
    ? playback.from
    : Math.min(DURATION, playback.from + (now - playback.startedAt) / 1000);

export const CyberVideo = () => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const playbackRef = useRef<Playback>({ startedAt: undefined, from: 0 });
  const [time, setTime] = useState(0);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [centers, setCenters] = useState<number[]>([]);
  const scale = useSyncExternalStore(
    subscribeToResize,
    () => Math.min(innerWidth / STAGE.width, innerHeight / STAGE.height),
    () => 1,
  );

  useEffect(() => {
    playbackRef.current.from = Number(new URLSearchParams(location.search).get("at") ?? 0);
    void document.fonts.ready.then(() =>
      setCenters(
        [...(pageRef.current?.querySelectorAll<HTMLElement>("[data-word]") ?? [])].map(
          (word) => word.offsetTop + word.offsetHeight / 2,
        ),
      ),
    );
    let frame = requestAnimationFrame(function paint(now) {
      const audio = audioRef.current;
      const playback = playbackRef.current;
      const next = getPlaybackTime(playback, now);
      setTime(next);
      if (playback.startedAt !== undefined && audio) {
        if (next >= DURATION) {
          playbackRef.current = { startedAt: undefined, from: DURATION };
          setIsPaused(true);
        } else if (next < NARRATION_SECONDS) {
          if (Math.abs(audio.currentTime - next) > AUDIO_DRIFT_SECONDS) audio.currentTime = next;
          if (audio.paused) void audio.play();
        }
      }
      frame = requestAnimationFrame(paint);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggle = () => {
    const audio = audioRef.current;
    const now = performance.now();
    const current = getPlaybackTime(playbackRef.current, now);
    setHasStarted(true);
    if (playbackRef.current.startedAt !== undefined) {
      playbackRef.current = { startedAt: undefined, from: current };
      audio?.pause();
      setIsPaused(true);
      return;
    }
    const from = current >= DURATION ? 0 : current;
    playbackRef.current = { startedAt: now, from };
    if (audio && from < NARRATION_SECONDS) {
      audio.currentTime = from;
      void audio.play();
    }
    setIsPaused(false);
  };

  const seek = (seconds: number) => {
    const isPlaying = playbackRef.current.startedAt !== undefined;
    playbackRef.current = { startedAt: isPlaying ? performance.now() : undefined, from: seconds };
    setHasStarted(true);
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.min(seconds, NARRATION_SECONDS);
    if (seconds >= NARRATION_SECONDS) audio.pause();
  };

  useEffect(() => {
    const toggleOnSpace = (event: KeyboardEvent) => {
      if (event.key !== " ") return;
      event.preventDefault();
      toggle();
    };
    addEventListener("keydown", toggleOnSpace);
    return () => removeEventListener("keydown", toggleOnSpace);
  });

  return (
    <main
      className={cn(
        "fixed inset-0 flex items-center justify-center overflow-hidden bg-white text-[#151515]",
        !isPaused && "cursor-none",
      )}
    >
      <div
        data-ready={centers.length > 0 ? "" : undefined}
        style={{ width: STAGE.width, height: STAGE.height, zoom: scale }}
        className="relative shrink-0 overflow-hidden bg-white"
      >
        <EssayPage time={time} pageRef={pageRef} centers={centers} />
        {hasStarted ? null : (
          <button
            type="button"
            onClick={toggle}
            className="absolute bottom-28 left-1/2 flex -translate-x-1/2 cursor-pointer items-center gap-5 rounded-full bg-[#151515] py-5 pr-10 pl-8 font-sans text-4xl font-medium text-white [&>span]:size-9"
          >
            <PlayPauseIcon isPaused />
            Play with sound
          </button>
        )}
      </div>
      <div
        className={cn(
          "fixed inset-x-0 bottom-0 flex items-center gap-3 bg-linear-to-t from-white via-white/90 px-5 pt-8 pb-4 transition-opacity duration-300",
          !isPaused && "opacity-0 focus-within:opacity-100 hover:opacity-100",
        )}
      >
        <MediaPlayChip isPaused={isPaused} isWaiting={false} onToggle={toggle} />
        <MediaSeekBar time={time} duration={DURATION} marks={[]} isDisabled={false} onSeek={seek} />
        <MediaClock time={time} duration={DURATION} failure={undefined} />
        <MediaMuteChip audioRef={audioRef} />
      </div>
      <audio ref={audioRef} src="/cyber.mp3" preload="auto" />
    </main>
  );
};
