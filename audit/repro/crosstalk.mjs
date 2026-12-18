// Does Next's per-request store leak across concurrent requests?
//
//   node audit/repro/crosstalk.mjs <port> [rounds]
//
// Every request asks /tenant, which renders request.headers.get("x-tenant").
// A response that carries a value it did not send is cross-request bleed.
import net from "node:net";

const port = Number(process.argv[2] ?? 3210);
const rounds = Number(process.argv[3] ?? 40);
const parallel = 24;

const ask = (path, tenant) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let text = "";
    const done = (note) => {
      socket.destroy();
      resolve({ tenant, path, note, text });
    };
    socket.setTimeout(10_000, () => done("TIMEOUT"));
    socket.on("error", (error) => done(`ERR:${error.code}`));
    socket.on("data", (chunk) => {
      text += chunk.toString("latin1");
      if (text.includes("</main>")) done();
    });
    socket.on("close", () => done());
    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n` +
        `x-tenant: ${tenant}\r\nX-Pad: ${"p".repeat(Number(tenant.split("-")[1] ?? 0) % 900)}\r\n\r\n`,
    );
  });

let mismatches = 0;
let timeouts = 0;
const started = Date.now();
for (let round = 0; round < rounds; round += 1) {
  const batch = [];
  for (let index = 0; index < parallel; index += 1) {
    const tenant = `t${round}-${index}`;
    batch.push(ask(index % 2 === 0 ? "/tenant" : "/who", tenant));
  }
  for (const { tenant, path, note, text } of await Promise.all(batch)) {
    const seen = /<main>(?:tenant\.\[|who\.)([^\]]*)\]/.exec(text)?.[1]?.replace(/<!-- -->/g, "");
    if (note === "TIMEOUT") timeouts += 1;
    if (path === "/tenant" && seen !== tenant) {
      mismatches += 1;
      if (mismatches <= 5)
        console.log(`MISMATCH sent=${tenant} got=${JSON.stringify(seen)} note=${note ?? ""}`);
    }
  }
}
const total = rounds * parallel;
console.log(
  `${total} concurrent requests in ${Date.now() - started}ms: ${mismatches} cross-request mismatches, ${timeouts} timeouts`,
);
