import { useId } from "react";
import { cn } from "cn";

const SPEAKER_PATH =
  "M160 32.25V223.69a8.29 8.29 0 0 1-3.91 7.18 8 8 0 0 1-9-.56l-65.57-51A4 4 0 0 1 80 176.16V79.84a4 4 0 0 1 1.55-3.15l65.57-51a8 8 0 0 1 10 .16A8.27 8.27 0 0 1 160 32.25ZM60 80H32A16 16 0 0 0 16 96v64a16 16 0 0 0 16 16H60a4 4 0 0 0 4-4V84A4 4 0 0 0 60 80Z";
const WAVES_PATH =
  "M186.77 100.84a8 8 0 0 0-.72 11.3 24 24 0 0 1 0 31.72 8 8 0 1 0 12 10.58 40 40 0 0 0 0-52.88A8 8 0 0 0 186.74 100.84ZM227.63 74.67a8 8 0 1 0-11.92 10.66 64 64 0 0 1 0 85.34 8 8 0 1 0 11.92 10.66 80 80 0 0 0 0-106.66Z";
const SLASH_CLASS_NAME =
  "transition-[clip-path] duration-250 ease-(--ease-out) motion-reduce:transition-none";

interface VolumeIconProps {
  isMuted: boolean;
}

export const VolumeIcon = (props: VolumeIconProps) => {
  const maskId = useId();
  const slashClip = props.isMuted ? "inset(0)" : "inset(0 100% 100% 0)";
  return (
    <svg
      aria-hidden
      viewBox="0 0 256 256"
      fill="currentColor"
      strokeLinecap="round"
      className="size-4 shrink-0"
    >
      <mask id={maskId}>
        <rect width={256} height={256} className="fill-white" />
        <line
          x1={48}
          y1={40}
          x2={208}
          y2={216}
          strokeWidth={48}
          style={{ clipPath: slashClip }}
          className={cn("stroke-black", SLASH_CLASS_NAME)}
        />
      </mask>
      <g mask={`url(#${maskId})`}>
        <path d={SPEAKER_PATH} />
        <path
          d={WAVES_PATH}
          className={cn(
            "origin-[160px_128px] transition-[opacity,scale] duration-250 ease-(--ease-out) motion-reduce:transition-none",
            props.isMuted && "scale-50 opacity-0",
          )}
        />
      </g>
      <line
        x1={48}
        y1={40}
        x2={208}
        y2={216}
        stroke="currentColor"
        strokeWidth={16}
        style={{ clipPath: slashClip }}
        className={SLASH_CLASS_NAME}
      />
    </svg>
  );
};
