import { IconReload, IconTriangleFill } from "@pierre/icons";
import { Spinner } from "@/components/ui/spinner";
import { useMotion } from "@/hooks/use-motion";
import type { RunState } from "@/hooks/use-run";

const HIDDEN = { opacity: 0, scale: 0.5, filter: "blur(4px)" };

const ICON_CLASS = "flex size-4 items-center justify-center";

interface RunIconProps {
  state: RunState;
}

export const RunIcon = (props: RunIconProps) => {
  const motion = useMotion();
  const icon =
    props.state === "running" ? (
      <Spinner />
    ) : props.state === "done" ? (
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
          key={props.state}
          initial={HIDDEN}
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
