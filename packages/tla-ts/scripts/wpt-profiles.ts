import { inflateSync } from "node:zlib";
import { getDisplayP3Value, getProfiledValue } from "./wpt-colors";
import type { Triple } from "./wpt-colors";

const BYTES = Array.from({ length: 256 }, (_value, index) => index / 255);

const readNumber = (data: Buffer, offset: number) => data.readInt32BE(offset) / 65_536;

// https://www.color.org/specification/ICC.1-2022-05.pdf
const readCurve = (tag: Buffer) => {
  if (tag.toString("latin1", 0, 4) === "curv") {
    const count = tag.readUInt32BE(8);
    if (count === 0) return BYTES;
    if (count === 1) return BYTES.map((part) => part ** (tag.readUInt16BE(12) / 256));
    return BYTES.map((part) => {
      const place = part * (count - 1);
      const low = Math.min(Math.floor(place), count - 2);
      const lower = tag.readUInt16BE(12 + low * 2);
      return (lower + (tag.readUInt16BE(14 + low * 2) - lower) * (place - low)) / 65_535;
    });
  }
  const kind = tag.readUInt16BE(8);
  const count = [1, 3, 4, 5, 7][kind];
  const given = Array.from({ length: count }, (_value, index) => readNumber(tag, 12 + index * 4));
  const power = given[0];
  const scale = given[1] ?? 1;
  const shift = given[2] ?? 0;
  const slope = kind < 3 ? 0 : given[3];
  const least = kind < 3 ? -shift / scale : given[4];
  const above = kind === 2 ? given[3] : (given[5] ?? 0);
  const below = kind === 2 ? given[3] : (given[6] ?? 0);
  return BYTES.map((part) =>
    part >= least ? (scale * part + shift) ** power + above : slope * part + below,
  );
};

const mapColors = (
  octets: Uint8Array,
  getValue: (red: number, green: number, blue: number) => number,
) => {
  for (let spot = 0; spot < octets.length; spot += 4) {
    const value = getValue(octets[spot], octets[spot + 1], octets[spot + 2]);
    octets[spot] = value >> 16;
    octets[spot + 1] = value >> 8;
    octets[spot + 2] = value;
  }
};

/** Turns the colors of a picture in Display P3 into sRGB. */
export const applyDisplayP3 = (octets: Uint8Array) =>
  mapColors(octets, (red, green, blue) => getDisplayP3Value([red / 255, green / 255, blue / 255]));

/** Turns the colors of a picture with a profile of primaries and curves into sRGB. */
export const applyProfile = (octets: Uint8Array, packed: Buffer) => {
  const profile = inflateSync(packed.subarray(packed.indexOf(0) + 2));
  const tags = new Map<string, Buffer>();
  for (let index = 0; index < profile.readUInt32BE(128); index += 1) {
    const entry = 132 + index * 12;
    const start = profile.readUInt32BE(entry + 4);
    tags.set(
      profile.toString("latin1", entry, entry + 4),
      profile.subarray(start, start + profile.readUInt32BE(entry + 8)),
    );
  }
  const primaries = ["rXYZ", "gXYZ", "bXYZ"].flatMap((name) => tags.get(name) ?? []);
  const curves = ["rTRC", "gTRC", "bTRC"].flatMap((name) => tags.get(name) ?? []).map(readCurve);
  if (primaries.length < 3 || curves.length < 3) return;
  const getRow = (offset: number): Triple => [
    readNumber(primaries[0], offset),
    readNumber(primaries[1], offset),
    readNumber(primaries[2], offset),
  ];
  const toX = getRow(8);
  const toY = getRow(12);
  const toZ = getRow(16);
  mapColors(octets, (red, green, blue) =>
    getProfiledValue([toX, toY, toZ], [curves[0][red], curves[1][green], curves[2][blue]]),
  );
};
