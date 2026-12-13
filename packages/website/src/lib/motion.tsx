import { domMax, LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";

export { AnimatePresence, m } from "motion/react";

interface MotionScopeProps {
  children: ReactNode;
}

export const MotionScope = (props: MotionScopeProps) => (
  <LazyMotion features={domMax} strict>
    <MotionConfig reducedMotion="user">{props.children}</MotionConfig>
  </LazyMotion>
);
