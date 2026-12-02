import { create } from "zustand";

interface PlaygroundView {
  hoveredName: string | undefined;
  hoveredStateId: string | undefined;
  isArrowsShown: boolean;
  isChartShown: boolean;
  isResultShown: boolean;
  hoverName: (name: string | undefined) => void;
  hoverState: (stateId: string | undefined) => void;
  setIsArrowsShown: (isArrowsShown: boolean) => void;
  setIsChartShown: (isChartShown: boolean) => void;
  setIsResultShown: (isResultShown: boolean) => void;
}

export const usePlaygroundView = create<PlaygroundView>()((set) => ({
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
