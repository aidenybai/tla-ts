import { IconTriangleFill } from "@pierre/icons";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { buttonVariants } from "@/components/ui/button-variants";

const RUN_HASH = "#run";

const BugRun = lazy(() =>
  import("@/components/bug-run").then((loaded) => ({ default: loaded.BugRun })),
);

const subscribeToHash = (onChange: () => void) => {
  addEventListener("hashchange", onChange);
  return () => removeEventListener("hashchange", onChange);
};

const closeRun = () => {
  history.replaceState(null, "", location.pathname + location.search);
  dispatchEvent(new HashChangeEvent("hashchange"));
};

export const BugRunLink = () => {
  const isRunning = useSyncExternalStore(
    subscribeToHash,
    () => location.hash === RUN_HASH,
    () => false,
  );
  return (
    <>
      <a href={RUN_HASH} className={buttonVariants({ className: "self-center" })}>
        <IconTriangleFill aria-hidden data-icon="inline-start" className="size-2.5 rotate-90" />
        Catch bugs
      </a>
      {isRunning && (
        <Suspense>
          <BugRun onClose={closeRun} />
        </Suspense>
      )}
    </>
  );
};
