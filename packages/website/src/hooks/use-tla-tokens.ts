import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { createHighlighter } from "@/lib/highlighter";
import type { OutputRow } from "@/lib/output-rows";
import type { Token } from "@/lib/site-data";

const NO_STYLE = {};

export const useTlaTokens = (
  lines: string[],
  ready: Record<number, Token[]> | undefined,
  rows: OutputRow[],
) => {
  const [highlight, setHighlight] = useState<Awaited<ReturnType<typeof createHighlighter>>>();
  const loading = useRef<Promise<void>>(undefined);
  const loadHighlighter = () => {
    loading.current ??= import("@/lib/highlighter")
      .then((loaded) => loaded.createHighlighter())
      .then(
        (created) => setHighlight(() => created),
        () => {
          loading.current = undefined;
        },
      );
  };
  const loadForOpenFold = useEffectEvent(loadHighlighter);
  const hasOpenFold = rows.some((row) => row.kind === "fold" && row.isOpen);
  useEffect(() => {
    if (hasOpenFold) loadForOpenFold();
  }, [hasOpenFold]);
  const getTokens = useMemo(
    () =>
      (number: number): Token[] =>
        ready?.[number] ??
        highlight?.(lines[number - 1], "tlaplus").lines[0] ?? [
          { content: lines[number - 1], style: NO_STYLE },
        ],
    [lines, ready, highlight],
  );
  return { getTokens, loadHighlighter };
};
