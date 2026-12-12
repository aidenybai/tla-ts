import { IconCheck, IconCopy, IconX } from "@pierre/icons";
import type { CopyStatus } from "@/hooks/use-copy";
import { useMotion } from "@/hooks/use-motion";

const HIDDEN = { opacity: 0, scale: 0.5 };

const ICONS = { idle: IconCopy, copied: IconCheck, failed: IconX };

const ICON_CLASS = "flex size-4 items-center justify-center";

interface CopyIconProps {
  status: CopyStatus;
}

export const CopyIcon = (props: CopyIconProps) => {
  const motion = useMotion();
  const Icon = ICONS[props.status];
  if (motion === undefined) {
    return (
      <span className={ICON_CLASS}>
        <Icon />
      </span>
    );
  }
  return (
    <motion.MotionScope>
      <motion.AnimatePresence mode="popLayout" initial={false}>
        <motion.m.span
          key={props.status}
          initial={HIDDEN}
          animate={{ opacity: 1, scale: 1 }}
          exit={HIDDEN}
          transition={{ type: "spring", duration: 0.3, bounce: 0 }}
          className={ICON_CLASS}
        >
          <Icon />
        </motion.m.span>
      </motion.AnimatePresence>
    </motion.MotionScope>
  );
};
