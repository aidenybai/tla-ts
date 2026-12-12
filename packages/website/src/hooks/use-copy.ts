import { useRef, useState } from "react";

const STATUS_MS = 1500;

export type CopyStatus = "idle" | "copied" | "failed";

export const COPY_STATUS_TEXT = { idle: "", copied: "Copied", failed: "Couldn’t copy" };

export const useCopy = (text: string) => {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const resetRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  return {
    status,
    copy: async () => {
      const nextStatus = await navigator.clipboard.writeText(text).then(
        (): CopyStatus => "copied",
        (): CopyStatus => "failed",
      );
      clearTimeout(resetRef.current);
      setStatus(nextStatus);
      resetRef.current = setTimeout(() => setStatus("idle"), STATUS_MS);
    },
  };
};
