import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const getUnits = (text: string) => getSequence(Buffer.from(text));
const getText = (printed: string) =>
  String.fromCharCode(...(printed.match(/\d+/g) ?? []).map(Number));

const OFFER = `v=0
o=- 1 1 IN IP4 127.0.0.1
s=-
t=0 0
a=group:BUNDLE 0 1
a=sendonly
m=video 9 UDP/TLS/RTP/SAVPF 96 97 98
c=IN IP4 0.0.0.0
a=mid:0
a=msid:stream track
a=rtpmap:96 VP8/90000
a=rtpmap:97 rtx/90000
a=fmtp:97 apt=96
a=rtpmap:98 VP9/90000
a=fmtp:98 profile-id=2
a=rid:low send
a=rid:high send
a=simulcast:send low;~high
m=audio 0 UDP/TLS/RTP/SAVPF 0
c=IN IP4 0.0.0.0
a=mid:1
`.replaceAll("\n", "\r\n");

const readOffer = (section: number, value: string) => `
LET parsed == SdpParse(${getUnits(OFFER)})
    media == parsed.media[${section}]
    Names(codecs) == JoinUnits([i \\in DOMAIN codecs |-> codecs[i].name], <<44>>)
IN ${value}`;

// https://www.rfc-editor.org/rfc/rfc9429#section-5.8 parses a description, and section 5.3.1 shares codecs.
it("reads the sections of a session description, and writes them again", async () => {
  const printed = await print(
    [
      readOffer(1, "SdpWrite(parsed)"),
      readOffer(1, "SdpDirection(parsed, media)"),
      readOffer(2, "SdpDirection(parsed, media)"),
      readOffer(1, `Names(SdpShared(SdpCodecs(media), SdpOwnCodecs(media.kind)))`),
      readOffer(2, "Names(SdpCodecs(media))"),
      readOffer(1, `JoinUnits(SdpLayers(media, ${getUnits("send")}), <<44>>)`),
      readOffer(1, "JoinUnits(SdpStreams(media) \\o SdpGroup(parsed), <<44>>)"),
    ],
    { isNative: true },
  );
  expect(printed.map(getText)).toEqual([
    OFFER,
    "sendonly",
    "inactive",
    "VP8,rtx",
    "PCMU",
    "low,high",
    "stream,0,1",
  ]);
});

it("names the line of a session description that is broken", async () => {
  const texts = [OFFER, OFFER.replace("m=video 9", () => "m=video 99999"), "v=1\r\n", ""];
  const printed = await print(
    texts.map((text) => `SdpParse(${getUnits(text)}).badLine`),
    { isNative: true },
  );
  expect(printed).toEqual(["0", "7", "1", "1"]);
});

// https://www.rfc-editor.org/rfc/rfc8839#section-5.1
it("reads the candidates of ICE", async () => {
  const getFields = (text: string) => `
LET one == SdpCandidate(${getUnits(text)})
IN IF one = Absent THEN ${getUnits("none")} ELSE JoinUnits(<<one.address, IntUnits(one.port), one.type, IntUnits(one.relatedPort)>>, <<32>>)`;
  const printed = await print(
    [
      "candidate:1 1 UDP 1677729535 192.0.2.3 45664 typ srflx raddr 10.0.1.1 rport 8998",
      "candidate:1 1 udp 1 192.0.2.3 45664 typ moon",
      "candidate:1 300 udp 1 192.0.2.3 45664 typ host",
    ].map(getFields),
    { isNative: true },
  );
  expect(printed.map(getText)).toEqual(["192.0.2.3 45664 srflx 8998", "none", "none"]);
});
