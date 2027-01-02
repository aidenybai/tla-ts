import { readFileSync } from "node:fs";
import type { Font } from "satori";
import subsetFont, { type SubsetOptions } from "subset-font";
import { CARD_TEXT } from "../src/lib/font-text";

const loadFont = async (
  name: string,
  source: string,
  variationAxes?: SubsetOptions["variationAxes"],
): Promise<Font> => ({
  name,
  data: await subsetFont(readFileSync(new URL(`../${source}`, import.meta.url)), CARD_TEXT, {
    targetFormat: "sfnt",
    variationAxes,
  }),
});

export const loadFonts = () =>
  Promise.all([
    loadFont("Whole Earth Modern", "fonts/whole-earth-modern/WEMLMRoman8-Regular.woff2"),
    loadFont("Inter", "node_modules/inter-ui/variable/InterVariable.woff2", {
      wght: 400,
      opsz: 28,
    }),
  ]);
