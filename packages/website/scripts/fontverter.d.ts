declare module "fontverter" {
  export const convert: (font: Buffer, format: "sfnt" | "woff" | "woff2") => Promise<Buffer>;
}
