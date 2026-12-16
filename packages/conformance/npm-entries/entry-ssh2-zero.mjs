import { Channel } from "./lib/Channel.js";
import { SFTP } from "./lib/protocol/SFTP.js";

const writeData = Buffer.from("hello");

const makeClient = () => {
  const packets = [];
  const protocol = {
    _remoteIdentRaw: Buffer.from("SSH-2.0-Test"),
    channelData: (id, data) => {
      packets.push(data.length);
      if (packets.length > 64) throw new Error("no progress");
    },
    channelExtData: (id, data, type) => {
      packets.push(data.length);
      if (packets.length > 64) throw new Error("no progress");
    },
    channelWindowAdjust: () => {},
    channelEOF: () => {},
    channelClose: () => {},
    channelSuccess: () => {},
    channelFailure: () => {},
  };
  return { packets, client: { _protocol: protocol } };
};

const chanInfo = (packetSize) => ({
  type: "session",
  incoming: { id: 1, window: 2 * 1024 * 1024, packetSize: 32 * 1024, state: "open" },
  outgoing: { id: 2, window: 2 * 1024 * 1024, packetSize, state: "open" },
});

const writeChannel = (packetSize) => {
  const { packets, client } = makeClient();
  const channel = new Channel(client, chanInfo(packetSize), {});
  let finished = false;
  try {
    channel._write(writeData, null, () => {
      finished = true;
    });
  } catch (err) {
    if (err.message !== "no progress") throw err;
  }
  return { packets: packets.join(","), finished };
};

const writeStderr = (packetSize) => {
  const { packets, client } = makeClient();
  const channel = new Channel(client, chanInfo(packetSize), { server: true });
  let finished = false;
  try {
    channel.stderr._write(writeData, null, () => {
      finished = true;
    });
  } catch (err) {
    if (err.message !== "no progress") throw err;
  }
  return { packets: packets.join(","), finished };
};

const writeSftp = (packetSize) => {
  const { packets, client } = makeClient();
  const sftp = new SFTP(client, chanInfo(packetSize), {});
  try {
    sftp.open("/tmp/x", "r", () => {});
  } catch (err) {
    if (err.message !== "no progress") throw err;
  }
  return { packets: packets.join(","), finished: undefined };
};

const zeroChannel = writeChannel(0);
const zeroStderr = writeStderr(0);
const zeroSftp = writeSftp(0);

const okChannel = writeChannel(4);
const okStderr = writeStderr(4);
const okSftp = writeSftp(100);

const fixed =
  zeroChannel.finished === true &&
  zeroChannel.packets === "5" &&
  zeroStderr.finished === true &&
  zeroStderr.packets === "5" &&
  zeroSftp.packets === "27";

export const outputs = {
  leaked: !fixed,
  fixed,
  controls:
    zeroChannel.packets !== "" &&
    zeroStderr.packets !== "" &&
    zeroSftp.packets !== "" &&
    okChannel.finished === true &&
    okChannel.packets === "4,1" &&
    okStderr.finished === true &&
    okStderr.packets === "4,1" &&
    okSftp.packets === "27",
};
