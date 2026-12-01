import { LazyMotion, MotionConfig } from "motion/react";
import { StrictMode, type ReactNode } from "react";

const loadMotionFeatures = () => import("@/lib/motion-features").then((loaded) => loaded.domMax);

interface LayoutProps {
  children: ReactNode;
}

const Layout = (props: LayoutProps) => (
  <StrictMode>
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">{props.children}</MotionConfig>
    </LazyMotion>
  </StrictMode>
);

export default Layout;
