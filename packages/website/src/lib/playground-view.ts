import { create } from "zustand";

export type PlaygroundMode = "code" | "statechart";

interface PlaygroundView {
  mode: PlaygroundMode;
  hoveredName: string | undefined;
  hoveredStateId: string | undefined;
  isArrowsShown: boolean;
  isChartShown: boolean;
  isResultShown: boolean;
  setMode: (mode: PlaygroundMode) => void;
  hoverName: (name: string | undefined) => void;
  hoverState: (stateId: string | undefined) => void;
  setIsArrowsShown: (isArrowsShown: boolean) => void;
  setIsChartShown: (isChartShown: boolean) => void;
  setIsResultShown: (isResultShown: boolean) => void;
}

export const usePlaygroundView = create<PlaygroundView>()((set) => ({
  mode: "code",
  setMode: (mode) => set({ mode }),
  hoveredName: undefined,
  hoveredStateId: undefined,
  isArrowsShown: true,
  isChartShown: true,
  isResultShown: false,
  hoverName: (hoveredName) => set({ hoveredName }),
  hoverState: (hoveredStateId) => set({ hoveredStateId }),
  setIsArrowsShown: (isArrowsShown) => set({ isArrowsShown }),
  setIsChartShown: (isChartShown) => set({ isChartShown }),
  setIsResultShown: (isResultShown) => set({ isResultShown }),
}));
