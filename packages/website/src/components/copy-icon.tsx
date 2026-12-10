import { IconCheck, IconCopy } from "@pierre/icons";
import { AnimatePresence, m } from "motion/react";

const HIDDEN = { opacity: 0, scale: 0.5 };

interface CopyIconProps {
  isCopied: boolean;
}

export const CopyIcon = (props: CopyIconProps) => (
  <AnimatePresence mode="popLayout" initial={false}>
    <m.span
      key={props.isCopied ? "copied" : "copy"}
      initial={HIDDEN}
      animate={{ opacity: 1, scale: 1 }}
      exit={HIDDEN}
      transition={{ type: "spring", duration: 0.3, bounce: 0 }}
      className="flex size-4 items-center justify-center"
    >
      {props.isCopied ? <IconCheck /> : <IconCopy />}
    </m.span>
  </AnimatePresence>
);
