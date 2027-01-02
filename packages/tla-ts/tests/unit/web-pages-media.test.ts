import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

const getWord = (value: number) => [
  value >>> 24,
  (value >> 16) & 255,
  (value >> 8) & 255,
  value & 255,
];
const getZeros = (count: number) => Array.from<number>({ length: count }).fill(0);
const getBox = (type: string, ...parts: number[][]) => {
  const body = parts.flat();
  return [...getWord(body.length + 8), ...Buffer.from(type), ...body];
};

const MOVIE_OF_2_SECONDS = [
  ...getBox("ftyp", [...Buffer.from("isom")], getWord(0)),
  ...getBox(
    "moov",
    getBox("mvhd", getZeros(12), getWord(10), getWord(20), getZeros(80)),
    getBox(
      "mvex",
      getBox("trex", getWord(0), getWord(1), getWord(1), getWord(1), getWord(4), getZeros(4)),
    ),
    getBox(
      "trak",
      getBox("tkhd", getZeros(12), getWord(1), getZeros(60), getWord(32 << 16), getWord(16 << 16)),
      getBox(
        "mdia",
        getBox("mdhd", getZeros(12), getWord(10), getWord(20), getZeros(4)),
        getBox("hdlr", getZeros(8), [...Buffer.from("vide")], getZeros(12)),
        getBox(
          "minf",
          getBox("stbl", getBox("stsd", getWord(0), getWord(1), getBox("avc1", getZeros(8)))),
        ),
      ),
    ),
  ),
];

const getFragmentOf5Frames = (time: number) => {
  const getMoof = (place: number) =>
    getBox(
      "moof",
      getBox(
        "traf",
        getBox("tfhd", getWord(0x20000), getWord(1)),
        getBox("tfdt", getWord(0), getWord(time)),
        getBox(
          "trun",
          getWord(0x401),
          getWord(5),
          getWord(place),
          getWord(0x2000000),
          ...Array.from({ length: 4 }, () => getWord(0x10000)),
        ),
      ),
    );
  return [...getMoof(getMoof(0).length + 8), ...getBox("mdat", getZeros(20))];
};

// https://w3c.github.io/media-source/#sourcebuffer-segment-parser-loop
it("buffers the frames that a MediaSource is given, and removes them", async () => {
  expect(
    await checkPage(`<video id="film" muted></video>
<script>
const ask = (isTrue, name) => { if (!isTrue) throw new Error(name); };
const hear = (target, type) => new Promise((resolve) => target.addEventListener(type, resolve, { once: true }));
const show = (ranges) => Array.from({ length: ranges.length }, (_value, index) => ranges.start(index).toFixed(1) + "-" + ranges.end(index).toFixed(1)).join();
const movie = new Uint8Array(${JSON.stringify(MOVIE_OF_2_SECONDS)});
const first = new Uint8Array(${JSON.stringify(getFragmentOf5Frames(0))});
const third = new Uint8Array(${JSON.stringify(getFragmentOf5Frames(15))});
const type = 'video/mp4; codecs="avc1.4d001e"';
(async () => {
  const source = new MediaSource();
  ask(MediaSource.isTypeSupported(type) && !MediaSource.isTypeSupported("video/mp4"), "types");
  ask(source.readyState === "closed" && Number.isNaN(source.duration), "closed");
  film.src = URL.createObjectURL(source);
  await hear(source, "sourceopen");
  const buffer = source.addSourceBuffer(type);
  const give = (bytes) => { buffer.appendBuffer(bytes); return hear(buffer, "updateend"); };
  await give(movie);
  ask(film.readyState === 1 && film.duration === 2 && film.videoWidth === 32, "metadata");
  ask(source.activeSourceBuffers[0] === buffer && buffer.videoTracks[0].sourceBuffer === buffer, "tracks");
  await give(first.subarray(0, first.length - 8));
  ask(show(buffer.buffered) === "0.0-0.3", "the whole frames of a part: " + show(buffer.buffered));
  try { buffer.timestampOffset = 1; ask(false, "offset in a segment"); } catch (error) { ask(error.name === "InvalidStateError", error.message); }
  await give(first.subarray(first.length - 8));
  await give(third);
  ask(show(film.buffered) === "0.0-0.5,1.5-2.0", "two ranges: " + show(film.buffered));
  ask(buffer.buffered === buffer.buffered, "the same ranges");
  buffer.timestampOffset = 1;
  await give(first);
  ask(show(film.buffered) === "0.0-0.5,1.0-2.0", "moved: " + show(film.buffered));
  source.endOfStream();
  ask(source.readyState === "ended", "the end");
  buffer.remove(0.2, 1.2);
  ask(source.readyState === "open" && buffer.updating, "opens again");
  await hear(buffer, "updateend");
  ask(show(buffer.buffered) === "0.0-0.2,1.5-2.0", "needed frames go too: " + show(buffer.buffered));
  await Promise.all([hear(film, "error"), give(new Uint8Array(16))]);
  ask(film.error.code === MediaError.MEDIA_ERR_DECODE && source.readyState === "ended", "a broken stream");
  film.removeAttribute("src");
  film.load();
  ask(source.readyState === "closed" && source.sourceBuffers.length === 0, "detached");
})();
</script>`),
  ).toEqual([undefined, undefined]);
});

it("comes back to the same states where a page feeds a SourceBuffer again and again", async () => {
  expect(
    await checkPage(`<video id="film"></video>
<script>
const source = new MediaSource();
film.src = URL.createObjectURL(source);
source.onsourceopen = () => {
  const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.4d001e"');
  const free = new Uint8Array([${getBox("free")}]);
  let isAborting = false;
  buffer.onupdatestart = () => { if (isAborting) buffer.abort(); };
  buffer.onupdateend = () => { isAborting = !isAborting; buffer.appendBuffer(free); };
  buffer.appendBuffer(free);
};
</script>`),
  ).toEqual([undefined, undefined]);
});
