import type { GlimmScopeHandle } from "glimm/react";
import { useEffect, useRef } from "react";

export const useRunSweep = (isSettled: boolean) => {
  const scopeRef = useRef<GlimmScopeHandle>(null);
  const settleRef = useRef<() => void>(undefined);
  useEffect(() => {
    if (!isSettled) return;
    settleRef.current?.();
    settleRef.current = undefined;
  }, [isSettled]);
  return {
    scopeRef,
    play: () =>
      scopeRef.current?.play({
        work: () =>
          new Promise<void>((resolve) => {
            settleRef.current = resolve;
          }),
      }),
  };
};
