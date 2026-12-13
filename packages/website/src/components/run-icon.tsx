import { IconReload, IconTriangleFill } from "@pierre/icons";
import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useMotion } from "@/hooks/use-motion";

const HIDDEN = { opacity: 0, scale: 0.5, filter: "blur(4px)" };

const ICON_CLASS = "flex size-4 items-center justify-center";

interface RunIconProps {
  isRunning: boolean;
  isDone: boolean;
}

export const RunIcon = (props: RunIconProps) => {
  const state = props.isRunning ? "running" : props.isDone ? "done" : "idle";
  const [firstState] = useState(state);
  const [hasChanged, setHasChanged] = useState(false);
  const motion = useMotion();
  if (state !== firstState && !hasChanged) setHasChanged(true);
  const icon = props.isRunning ? (
    <Spinner />
  ) : props.isDone ? (
    <IconReload className="size-4" />
  ) : (
    <IconTriangleFill className="size-3 rotate-90" />
  );
  if (motion === undefined) {
    return (
      <span data-icon="inline-start" className={ICON_CLASS}>
        {icon}
      </span>
    );
  }
  return (
    <motion.MotionScope>
      <motion.AnimatePresence mode="popLayout" initial={false}>
        <motion.m.span
          key={state}
          initial={hasChanged ? HIDDEN : false}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={HIDDEN}
          transition={{ type: "spring", duration: 0.3, bounce: 0 }}
          data-icon="inline-start"
          className={ICON_CLASS}
        >
          {icon}
        </motion.m.span>
      </motion.AnimatePresence>
    </motion.MotionScope>
  );
};
