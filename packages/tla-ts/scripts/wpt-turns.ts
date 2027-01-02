export interface Picture {
  width: number;
  height: number;
  octets: Uint8Array;
  /** The same picture without the turn that its EXIF tags ask for, where they ask for one. */
  plain?: Picture;
}

export type ReadPicture = (url: string) => Picture | undefined;

export const readTurn = (tiff: Buffer) => {
  const isLittle = tiff[0] === 0x49;
  const readShort = (offset: number) =>
    isLittle ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset);
  const start = isLittle ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let index = 0; index < readShort(start); index += 1) {
    const entry = start + 2 + index * 12;
    if (readShort(entry) === 274) return readShort(entry + 8);
  }
  return 1;
};

export const getTurned = (picture: Picture, turn: number): Picture => {
  if (turn < 2 || turn > 8) return picture;
  const isCrossed = turn > 4;
  const width = isCrossed ? picture.height : picture.width;
  const height = isCrossed ? picture.width : picture.height;
  const octets = new Uint8Array(picture.octets.length);
  for (let spot = 0; spot < width * height; spot += 1) {
    const across = isCrossed ? Math.floor(spot / width) : spot % width;
    const down = isCrossed ? spot % width : Math.floor(spot / width);
    const column = [2, 3, 7, 8].includes(turn) ? picture.width - 1 - across : across;
    const row = [3, 4, 6, 7].includes(turn) ? picture.height - 1 - down : down;
    const from = (row * picture.width + column) * 4;
    octets.set(picture.octets.subarray(from, from + 4), spot * 4);
  }
  return { width, height, octets, plain: picture };
};
