import { readFileSync } from "node:fs";
import satori, { type Font } from "satori";
import sharp from "sharp";
import subsetFont, { type SubsetOptions } from "subset-font";
import { CARD_TEXT } from "../src/lib/font-text";
import { LOGO_PATH } from "../src/lib/logo";
import type { Logo } from "../src/lib/site-data";

const WIDTH = 1200;
const HEIGHT = 630;
// Slack crops a card to its middle square, so the text stays inside it.
const COLUMN_WIDTH = 590;
const LONG_TITLE = 60;
const BACKGROUND = "#0a0a0a";
const FOREGROUND = "#ededed";
const MUTED = "#a1a1a1";
export const RED = "#f97583";
const SPOT_SIZE = 16;

export interface Place {
  x: number;
  y: number;
}

export interface SocialCard {
  title: string;
  summary: string;
  label?: string;
  logo?: Logo;
  /** The spot on the art that the card is about. */
  spot?: Place;
}

const loadFont = async (
  name: string,
  source: string,
  variationAxes?: SubsetOptions["variationAxes"],
): Promise<Font> => ({
  name,
  data: await subsetFont(readFileSync(new URL(`../${source}`, import.meta.url)), CARD_TEXT, {
    targetFormat: "truetype",
    variationAxes,
  }),
});

const loadFonts = () =>
  Promise.all([
    loadFont("Schola", "fonts/tex-gyre-schola/texgyreschola-regular.otf"),
    loadFont("Inter", "node_modules/inter-ui/variable/InterVariable.woff2", {
      wght: 400,
      opsz: 28,
    }),
  ]);

let fonts: ReturnType<typeof loadFonts> | undefined;

const drawable = new Set(CARD_TEXT);
const getDrawable = (text: string) =>
  Array.from(text, (character) => (drawable.has(character) ? character : "…"))
    .join("")
    .replace(/…(?:\s*…)+/g, "…");

export const renderArt = (art: string) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="${BACKGROUND}"/>${art}</svg>`,
    ),
  )
    .png()
    .toBuffer();

export const renderCard = async (card: SocialCard, art: Buffer) => {
  const text = await satori(
    <div style={{ display: "flex", width: "100%", height: "100%" }}>
      {card.spot && (
        <div
          style={{
            position: "absolute",
            left: card.spot.x - SPOT_SIZE / 2,
            top: card.spot.y - SPOT_SIZE / 2,
            width: SPOT_SIZE,
            height: SPOT_SIZE,
            borderRadius: SPOT_SIZE,
            backgroundColor: RED,
          }}
        />
      )}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: COLUMN_WIDTH,
          height: "100%",
          margin: "0 auto",
          paddingTop: 60,
          color: FOREGROUND,
          fontFamily: "Inter",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", fontSize: 24, color: MUTED }}>
          <svg width="27" height="27" viewBox="0 0 9 9" fill={FOREGROUND}>
            <path d={LOGO_PATH} />
          </svg>
          <div style={{ marginLeft: 12, fontFamily: "Schola", fontSize: 30, color: FOREGROUND }}>
            TLA-ts
          </div>
          {card.label && <div style={{ margin: "0 12px" }}>/</div>}
          {card.logo && (
            <svg
              width="24"
              height="24"
              viewBox={card.logo.viewBox}
              fill={MUTED}
              style={{ marginRight: 10 }}
            >
              <path d={card.logo.path} />
            </svg>
          )}
          {card.label}
        </div>
        <div
          style={{
            display: "block",
            marginTop: 36,
            fontFamily: "Schola",
            fontSize: card.title.length > LONG_TITLE ? 38 : 48,
            lineHeight: 1.2,
            lineClamp: 4,
          }}
        >
          {getDrawable(card.title)}
        </div>
        <div
          style={{
            display: "block",
            marginTop: 18,
            fontSize: 24,
            lineHeight: 1.4,
            color: MUTED,
            lineClamp: 3,
          }}
        >
          {getDrawable(card.summary)}
        </div>
      </div>
    </div>,
    { width: WIDTH, height: HEIGHT, fonts: await (fonts ??= loadFonts()) },
  );
  return sharp(art)
    .composite([{ input: Buffer.from(text) }])
    .png({ palette: true, effort: 1 })
    .toBuffer();
};
