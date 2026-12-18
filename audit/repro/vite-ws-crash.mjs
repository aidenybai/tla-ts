const port = process.argv[2] ?? "5193";
const event = process.argv[3] ?? "vite:invalidate";
const data = JSON.parse(process.argv[4] ?? "null");
const ws = new WebSocket(`ws://127.0.0.1:${port}/`, ["vite-hmr"]);
ws.addEventListener("open", () => {
  console.log("OPEN");
  ws.send(JSON.stringify({ type: "custom", event, data }));
  setTimeout(() => {
    ws.close();
    process.exit(0);
  }, 500);
});
ws.addEventListener("message", (message) => console.log("MSG", String(message.data).slice(0, 300)));
ws.addEventListener("close", (message) => console.log("CLOSE", message.code, message.reason));
ws.addEventListener("error", () => console.log("ERR"));
setTimeout(() => {
  console.log("TIMEOUT");
  process.exit(1);
}, 2000);
