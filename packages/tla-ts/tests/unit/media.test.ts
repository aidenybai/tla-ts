import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const getUnits = (text: string) => getSequence(Buffer.from(text));
const getText = (printed: string) =>
  String.fromCharCode(...(printed.match(/\d+/g) ?? []).map(Number));

const WEBM =
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIpEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggIT7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiEB5AAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYiOAPSVmrHtn5yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBILqBEJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjMuMTYuMTAwc3PWY8CLY8WIjgD0lZqx7Z9nyKFFo4dFTkNPREVSRIeUTGF2YzYzLjI0LjEwMCBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjQwMDAwMDAwMAAfQ7Z12eeBAKO9gQAAgPACAJ0BKiAAEAAARwiFhYiFhIgCAgJ1qgP4A/oCCgIdwP79bvP/45k3MMT/jm3/8WE8DijI//FRAKOVgQDIALEBAAEQEAAYABhYL/QACEAAHFO7a5G7j7OBALeK94EB8YIBtfCBAw==";
const MP4 =
  "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAAhmcmVlAAABKm1kYXQBPjQJDDJI0GGbnz8au5bRiJIiRIhBfBBrv84INd6YKL74INd/nAa+9CotmqOXvYTqZ0JJpoqqppuNR5iqqmmiqRMSKppoqqpiiqE0KkFRUgqFQIKkKkFSAgqQVAKkAVIKipBUVqgqQEIVIKkKkFSAQqQVIVIKkAVIKgADMzkFRnMypDgBMjQJDCI43CmbqmupZUskkSIkQgZPhPuXw3n0P/EHvD8Zs/uf4N7w5GYq8ML/30d3aOTMn3Hw376Mnwn3h+G8+h/4HuWRtgGU8L+DyRlBMIgyh4mIwPC8ygGVSK7yMsGFkUDwsqkWBUAxJQTWMLxPIywphZGJKCaxGWB5GWFMLxMSUGFkUIJpAAPMxRlgeFlUwvE8jLBhZGJLA8LKpwAAAuptb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAB9AAAABkAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACOXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAABkAAAAAAAAAAAAAAAAQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAAZAAAAQAAAEAAAAAAbFtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAB9AAAAIABpBAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAAFcbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAEgc3RibAAAAH5zdHNkAAAAAAAAAAEAAABubXA0YQAAAAAAAAABAAAAAAAAAAAAAQAQAAAAAB9AAAAAAAA2ZXNkcwAAAAADgICAJQABAASAgIAXQBUAAAAAACNmAAAjZgWAgIAFFYhW5QAGgICAAQIAAAAUYnRydAAAAAAAACNmAAAjZgAAABhzdHRzAAAAAAAAAAEAAAACAAAEAAAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAAIQAAACeAAAAFHN0Y28AAAAAAAAAAQAAACwAAAAac2dwZAEAAAByb2xsAAAAAgAAAAH//wAAABxzYmdwAAAAAHJvbGwAAAABAAAAAgAAAAEAAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0";
const OGG =
  "T2dnUwACAAAAAAAAAAC/wawkAAAAAApSRPEBE09wdXNIZWFkAQE4AUAfAAAAAABPZ2dTAAAAAAAAAAAAAL/BrCQBAAAA/hv1PwE+T3B1c1RhZ3MNAAAATGF2ZjYzLjE2LjEwMAEAAAAdAAAAZW5jb2Rlcj1MYXZjNjMuMjQuMTAwIGxpYm9wdXNPZ2dTAASYCgAAAAAAAL/BrCQCAAAAMjE57wMNFw8Ig8ok48IgaDQeqk3oCKcaXYqYLl9aylEr1T75KdeosRClK4AIoYnSAjwPEMhnjQhF54A=";

const getSummary = (file: string) =>
  `LET file == ReelRead(${getSequence(Buffer.from(file, "base64"))})
       Languages(tracks) == ConcatMap(tracks, LAMBDA track : <<59>> \\o track.language)
   IN NumToString(file.duration) \\o <<32>> \\o IntUnits(file.width) \\o <<120>> \\o IntUnits(file.height) \\o Languages(file.audio) \\o <<32>> \\o IntUnits(Len(file.video))`;

// https://www.rfc-editor.org/rfc/rfc7845#section-4.3 takes the pre-skip off the last file's duration.
it("reads the durations, sizes and tracks of media files", async () => {
  const printed = await print([WEBM, MP4, OGG].map(getSummary), { isNative: true });
  expect(printed.map(getText)).toEqual(["0.4 32x16 1", "0.05 0x0;fra 0", "0.05 0x0; 0"]);
});

it("tells which types it can play", async () => {
  const types = [
    'video/webm; codecs="vp9, opus"',
    "video/webm",
    "audio/mpeg",
    "video/x-unknown",
    "application/octet-stream",
    'audio/mp4; codecs="mp4a.40.2"',
    'audio/mp4; codecs="mp4a.40."',
    'audio/mp4; codecs="mp4a.40"',
  ];
  const printed = await print(
    types.map((type) => `ReelCanPlay(${getUnits(type)})`),
    { isNative: true },
  );
  expect(printed.map(getText)).toEqual(["probably", "maybe", "maybe", "", "", "probably", "", ""]);
});

const VTT = `WEBVTT

REGION
id:fred
width:40%

intro
00:01.500 --> 01:00:02.250 region:fred line:5 align:start
Hello <b>world</b>
again

NOTE a comment

00:61.000 --> 00:62.000
no such second

00:03.000 --> 00:02.000 position:10%,line-left size:120%
backwards`;

const getCue = (index: number) =>
  `LET cue == VttRead(${getUnits(VTT)}).cues[${index}]
   IN JoinUnits(<<cue.id.value, NumToString(cue.start), NumToString(cue.end), cue.align.value, cue.text.value, NumToString(cue.size.value), IntUnits(cue.region)>>, <<124>>)`;

// https://w3c.github.io/webvtt/#webvtt-parser-algorithm
it("reads a WebVTT file's cues and regions", async () => {
  const [first, second, count] = await print(
    [getCue(1), getCue(2), `IntUnits(Len(VttRead(${getUnits(VTT)}).cues))`],
    { isNative: true },
  );
  expect(getText(first)).toBe("intro|1.5|3602.25|start|Hello <b>world</b>\nagain|100|0");
  expect(getText(second)).toBe("|3|2|center|backwards|100|0");
  expect(getText(count)).toBe("2");
});

it("refuses a WebVTT file without its signature", async () => {
  const [refused] = await print([`VttRead(${getUnits("WEBVT\n\n")}) = Absent`], { isNative: true });
  expect(refused).toBe("TRUE");
});
