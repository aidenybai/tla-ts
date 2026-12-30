import { expect, it } from "vite-plus/test";
import { decodePicture } from "../../scripts/wpt-pictures";

const read = (text: string) => decodePicture(Buffer.from(text, "base64"));

// http://www.schaik.com/pngsuite/
const LACED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgAQAAAAEsBnfPAAAABGdBTUEAAYagMeiWXwAAAJBJREFUeJwtjTEOwjAMRd/GgsQVGHoApC4Zergeg7En4AxWOQATY6WA2FgsZckQNXxLeLC/v99PcBaMGeesuXCj8tHe2Wlc5b9ZY9/ZKq9Mn9kn6kSeZIffW5w255m5G98IK01L1AFP5AFLAat6F67mlNKNMootY4N6cEUeFkhwLZqf9KEdL3pRqiHloYx//QCU41EdZhgi8gAAAABJRU5ErkJggg==";
const PLAIN_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgAQAAAABbAUdZAAAABGdBTUEAAYagMeiWXwAAAFtJREFUeJwtzLEJAzAMBdHr0gSySiALejRvkBU8gsGNCmFFB1Hx4IovqurSpIRszqklUwbnUzRXEuIRsiG/SyY9G0JzJSVei9qynm9qyjBpLp0pYW7pbzBl8L8fEIdJL9AvFMkAAAAASUVORK5CYII=";

const LACED_GIF =
  "R0lGODlhAwAJAPQAAAAAABQAAAAfADAAAAA7AEwAAGgAAABXAABzAIQAAKAAALwAANgAAPQAAACPAACrAADHAADjAAD/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACH5BAEAAAAALAAAAAADAAkAQAUWYCABjQAkDlBAwHIAQwQYD6AgAEMAIQA7";
const MOVING_GIF =
  "R0lGODlhAwAJAPQAAAAAABQAAAAfADAAAAA7AEwAAGgAAABXAABzAIQAAKAAALwAANgAAPQAAACPAACrAADHAADjAAD/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACH5BAEAAAAALAAAAAADAAkAAAUWYCABQwQUEGA8QOIACgIsB8AQQCMAIQAh+QQBAAAAACwAAAAAAwAJAAAFFmAgAUMEFBBgPEDiAAoCLAfAEEAjACEAOw==";

it("reads an interlaced PNG as its twin without interlacing", () => {
  expect(read(LACED_PNG)).toEqual(read(PLAIN_PNG));
});

it("reads the rows of an interlaced GIF in their order, with its clear color", () => {
  const picture = read(LACED_GIF);
  const pixels = Buffer.from(picture?.octets ?? [])
    .toString("hex")
    .match(/.{24}/g);
  expect(pixels).toEqual([
    "140000ff00ff00ff00000000",
    "300000ff00e300ff00000000",
    "4c0000ff00c700ff00000000",
    "680000ff00ab00ff00000000",
    "840000ff008f00ff00000000",
    "a00000ff007300ff00000000",
    "bc0000ff005700ff00000000",
    "d80000ff003b00ff00000000",
    "f40000ff001f00ff00000000",
  ]);
});

it("refuses a GIF that moves", () => {
  expect(read(MOVING_GIF)).toBeUndefined();
});
