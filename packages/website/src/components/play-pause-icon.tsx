const PLAY_LEFT = "polygon(25% 12%, 56.25% 29.7%, 56.25% 70.3%, 25% 88%)";
const PLAY_RIGHT = "polygon(56.25% 29.7%, 92% 50%, 92% 50%, 56.25% 70.3%)";
const PAUSE_LEFT = "polygon(15.6% 12.5%, 43.75% 12.5%, 43.75% 87.5%, 15.6% 87.5%)";
const PAUSE_RIGHT = "polygon(56.25% 12.5%, 84.4% 12.5%, 84.4% 87.5%, 56.25% 87.5%)";
const HALF_CLASS_NAME =
  "absolute inset-0 bg-current transition-[clip-path] duration-300 ease-(--ease-out) forced-color-adjust-none motion-reduce:transition-none forced-colors:bg-[ButtonText]";

interface PlayPauseIconProps {
  isPaused: boolean;
}

export const PlayPauseIcon = (props: PlayPauseIconProps) => (
  <span aria-hidden className="relative size-4 shrink-0">
    <span
      style={{ clipPath: props.isPaused ? PLAY_LEFT : PAUSE_LEFT }}
      className={HALF_CLASS_NAME}
    />
    <span
      style={{ clipPath: props.isPaused ? PLAY_RIGHT : PAUSE_RIGHT }}
      className={HALF_CLASS_NAME}
    />
  </span>
);
