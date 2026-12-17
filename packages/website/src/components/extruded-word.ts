const LAYER_PX = 0.75;
const ORBIT_PER_MS = 0.00078;
const LETTER_PHASE = 0.5;

interface ExtrudedWord {
  text: string;
  font: string;
  size: number;
  left: number;
  baseline: number;
  scale: number;
  time: number;
  lift: number;
  alpha: number;
}

const getShade = (level: number) => `rgb(${level} ${level} ${level})`;

export const drawExtrudedWord = (context: CanvasRenderingContext2D, word: ExtrudedWord) => {
  context.font = word.font;
  context.textBaseline = "alphabetic";
  context.globalAlpha = word.alpha;
  const unit = word.size / 48;
  const middle = word.baseline - word.size * 0.33;
  for (let index = 0; index < word.text.length; index++) {
    const letter = word.text[index];
    const width = context.measureText(letter).width;
    const before = context.measureText(word.text.slice(0, index + 1)).width - width;
    const phase = word.time * ORBIT_PER_MS + index * LETTER_PHASE;
    const across = Math.sin(phase);
    const depth = Math.cos(phase);
    const size = 1 + (0.05 + 0.03 * depth) * word.lift;
    const matrix = new DOMMatrix()
      .translateSelf(
        word.left + before + width / 2 + 1.5 * unit * across * word.lift,
        middle + 2 * unit * depth * word.lift,
      )
      .rotateSelf(
        (-10 - 9 * across) * word.lift,
        (-15 - 13 * depth) * word.lift,
        (-1 + 1.5 * across) * word.lift,
      )
      .scaleSelf(size, size, size);
    const reach = word.size * 0.2 * word.lift;
    const extrusionX = matrix.m31 * reach;
    const extrusionY = matrix.m32 * reach;
    const layers = Math.ceil(Math.hypot(extrusionX, extrusionY) / LAYER_PX);
    for (let layer = layers; layer >= 0; layer--) {
      const back = layers === 0 ? 0 : layer / layers;
      context.setTransform(
        matrix.m11 * word.scale,
        matrix.m12 * word.scale,
        matrix.m21 * word.scale,
        matrix.m22 * word.scale,
        (matrix.m41 + extrusionX * (0.5 - back)) * word.scale,
        (matrix.m42 + extrusionY * (0.5 - back)) * word.scale,
      );
      if (layer === 0) {
        const face = context.createLinearGradient(0, -word.size * 0.75, 0, word.size * 0.3);
        face.addColorStop(0, getShade(255));
        face.addColorStop(1, getShade(255 - 60 * word.lift));
        context.fillStyle = face;
      } else context.fillStyle = getShade(150 - 95 * back);
      context.fillText(letter, -width / 2, word.size * 0.33);
    }
  }
  context.resetTransform();
  context.globalAlpha = 1;
};
