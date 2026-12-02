import { create } from "zustand";

export type PlaygroundMode = "code" | "statechart";

interface PlaygroundView {
  mode: PlaygroundMode;
  hoveredName: string | undefined;
  hoveredStateId: string | undefined;
  isArrowsShown: boolean;
  isResultShown: boolean;
  setMode: (mode: PlaygroundMode) => void;
  hoverName: (name: string | undefined) => void;
  hoverState: (stateId: string | undefined) => void;
  setIsArrowsShown: (isArrowsShown: boolean) => void;
  setIsResultShown: (isResultShown: boolean) => void;
}

export const usePlaygroundView = create<PlaygroundView>()((set) => ({
  mode: "code",
  setMode: (mode) => set({ mode }),
  hoveredName: undefined,
  hoveredStateId: undefined,
  isArrowsShown: true,
  isResultShown: false,
  hoverName: (hoveredName) => set({ hoveredName }),
  hoverState: (hoveredStateId) => set({ hoveredStateId }),
  setIsArrowsShown: (isArrowsShown) => set({ isArrowsShown }),
  setIsResultShown: (isResultShown) => set({ isResultShown }),
}));
