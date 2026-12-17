import { IconCheck, IconCopy, IconX } from "@pierre/icons";
import { cn } from "cn";
import type { CopyStatus } from "@/hooks/use-copy";

const ICONS = [
  { status: "idle", Icon: IconCopy },
  { status: "copied", Icon: IconCheck },
  { status: "failed", Icon: IconX },
] as const;

interface CopyIconProps {
  status: CopyStatus;
}

export const CopyIcon = (props: CopyIconProps) => (
  <span className="grid size-4 place-items-center">
    {ICONS.map((icon) => (
      <span
        key={icon.status}
        className={cn(
          "col-start-1 row-start-1 flex transition-[opacity,scale,filter] duration-200 ease-out",
          icon.status !== props.status &&
            "scale-50 opacity-0 blur-[2px] motion-reduce:scale-100 motion-reduce:blur-none",
        )}
      >
        <icon.Icon />
      </span>
    ))}
  </span>
);
