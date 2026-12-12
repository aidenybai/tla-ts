import { IconCheck, IconCopy, IconX } from "@pierre/icons";
import { AnimatePresence, m } from "motion/react";
import type { CopyStatus } from "@/hooks/use-copy";

const HIDDEN = { opacity: 0, scale: 0.5 };

const ICONS = { idle: IconCopy, copied: IconCheck, failed: IconX };

interface CopyIconProps {
  status: CopyStatus;
}

export const CopyIcon = (props: CopyIconProps) => {
  const Icon = ICONS[props.status];
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <m.span
        key={props.status}
        initial={HIDDEN}
        animate={{ opacity: 1, scale: 1 }}
        exit={HIDDEN}
        transition={{ type: "spring", duration: 0.3, bounce: 0 }}
        className="flex size-4 items-center justify-center"
      >
        <Icon />
      </m.span>
    </AnimatePresence>
  );
};
