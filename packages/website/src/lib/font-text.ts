const getText = (ranges: number[][]) =>
  ranges
    .map((entry) =>
      Array.from({ length: entry[1] - entry[0] + 1 }, (_code, index) =>
        String.fromCodePoint(entry[0] + index),
      ).join(""),
    )
    .join("");

export const ASCII_TEXT = getText([[0x20, 0x7e]]);

export const FONT_TEXT = getText([
  [0x20, 0x7e],
  [0xa0, 0xa0],
  [0xb7, 0xb7],
  [0xd7, 0xd7],
  [0x2010, 0x2027],
  [0x2030, 0x203a],
  [0x20ac, 0x20ac],
  [0x2122, 0x2122],
  [0x2190, 0x2193],
  [0x21b5, 0x21b5],
  [0x2212, 0x2212],
  [0x2318, 0x2318],
]);
