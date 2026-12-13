import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { PLAYGROUND_EXAMPLES } from "@/lib/playground-examples";

const WRITE_DELAY_MS = 200;

const readSharedFile = () => {
  const shared = new URLSearchParams(location.hash.slice(1));
  const code = shared.get("code");
  const fileName =
    shared.get("file") ?? (code === null ? PLAYGROUND_EXAMPLES[0].fileName : "example.ts");
  return code === null
    ? PLAYGROUND_EXAMPLES.find((example) => example.fileName === fileName)
    : { fileName, source: code };
};

export const usePlaygroundFile = (onOpen: () => void) => {
  const [file, setFile] = useState(PLAYGROUND_EXAMPLES[0]);
  const open = useEffectEvent(() => {
    const shared = readSharedFile();
    if (shared === undefined) history.replaceState(null, "", location.pathname + location.search);
    const opened = shared ?? PLAYGROUND_EXAMPLES[0];
    if (opened.fileName === file.fileName && opened.source === file.source) return;
    onOpen();
    setFile(opened);
  });
  useLayoutEffect(() => {
    open();
    delete document.documentElement.dataset.shared;
    addEventListener("hashchange", open);
    return () => removeEventListener("hashchange", open);
  }, []);
  const fileName = file.fileName;
  const source = file.source;
  useEffect(() => {
    const write = () => {
      const shared = readSharedFile();
      if (shared?.fileName === fileName && shared.source === source) return;
      const example = PLAYGROUND_EXAMPLES.find((found) => found.fileName === fileName);
      history.replaceState(
        null,
        "",
        `#${new URLSearchParams(example?.source === source ? { file: fileName } : { file: fileName, code: source })}`,
      );
    };
    // HACK: Safari throws past 100 replaceState calls in 10 seconds, so the hash waits for a pause in typing.
    const timer = setTimeout(write, WRITE_DELAY_MS);
    addEventListener("pagehide", write);
    return () => {
      clearTimeout(timer);
      removeEventListener("pagehide", write);
    };
  }, [fileName, source]);
  return {
    fileName,
    source,
    edit: (nextSource: string) => setFile({ fileName, source: nextSource }),
    select: (nextFileName: string) =>
      setFile(PLAYGROUND_EXAMPLES.find((example) => example.fileName === nextFileName) ?? file),
  };
};
