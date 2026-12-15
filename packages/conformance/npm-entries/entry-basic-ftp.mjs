import { createServer } from "node:net";
import { Client } from "./src/index.ts";

const runGreeting = (chunks, delayMs, timeoutMs) =>
  new Promise((resolve) => {
    let server;
    let client;
    let timer;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (client) client.close();
      server.close();
      resolve(value);
    };
    server = createServer((socket) => {
      socket.on("error", () => {});
      let index = 0;
      const sendNext = () => {
        if (index === chunks.length) return;
        socket.write(chunks[index]);
        index++;
        if (index < chunks.length) timer = setTimeout(sendNext, delayMs);
      };
      sendNext();
    });
    server.on("error", () => finish({ resolved: false, message: "server error" }));
    server.listen(0, "127.0.0.1", () => {
      client = new Client(0);
      client.connect("127.0.0.1", server.address().port).then(
        (res) => finish({ resolved: true, message: res.message }),
        (err) => finish({ resolved: false, message: err.message }),
      );
    });
    timer = setTimeout(() => finish({ resolved: false, message: "timeout" }), timeoutMs);
  });

const splitCode = await runGreeting(["2", "20 Hi\r\n"], 20, 150);
const splitMultiline = await runGreeting(["220-Welcome\r\n", "220 ready\r\n"], 20, 150);
const whole = await runGreeting(["220 Hi\r\n"], 20, 150);

const fixed = splitCode.resolved === true && splitCode.message === "220 Hi";

export const outputs = {
  leaked: !fixed,
  fixed,
  controls:
    whole.resolved === true &&
    whole.message === "220 Hi" &&
    splitMultiline.resolved === true &&
    splitMultiline.message === "220-Welcome\n220 ready",
};
