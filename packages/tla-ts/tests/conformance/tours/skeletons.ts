const HEADER = 40;
const ROW = 24;
const ROWS = 3;
let loaded = 0;
let skeletons = ROWS;

export const load = () => {
  if (skeletons > 0) {
    loaded += 1;
    skeletons -= 1;
  }
};

export const isWhole = () => loaded >= 0 && skeletons >= 0 && loaded + skeletons === ROWS;

export const isFooterStill = () => HEADER + (loaded + skeletons) * ROW === HEADER + ROWS * ROW;

export const getLoaded = () => loaded;

export const getFooterTop = () => HEADER + (loaded + skeletons) * ROW;
