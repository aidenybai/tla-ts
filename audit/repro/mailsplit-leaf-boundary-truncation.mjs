import { createServer, request } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const nodeModulesDir = process.env.MAILSPLIT_NODE_MODULES;
const requirePackage = (name) => {
  const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, name, "package.json") : "";
  if (!packageJsonPath || !existsSync(packageJsonPath)) {
    console.error(`Set MAILSPLIT_NODE_MODULES to a node_modules containing ${name}`);
    process.exit(1);
  }
  return JSON.parse(readFileSync(packageJsonPath, "utf8"));
};
const mailsplitVersion = requirePackage("@zone-eu/mailsplit").version;
const mailparserVersion = requirePackage("mailparser").version;
const postalMimeVersion = requirePackage("postal-mime").version;
if (mailsplitVersion !== "5.4.31" || mailparserVersion !== "3.15.5" || postalMimeVersion !== "4.2.1") {
  console.error({ mailsplitVersion, mailparserVersion, postalMimeVersion });
  process.exit(1);
}

const { simpleParser } = await import(join(nodeModulesDir, "mailparser/dist/esm/index.js"));
const { default: PostalMime } = await import(join(nodeModulesDir, "postal-mime/dist/esm/postal-mime.js"));

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.MAILSPLIT_PORT ?? 39636);
const base = `http://${hostAddress}:${port}`;

const htmlMessage = [
  'From: "Attacker" <attacker@example.test>',
  'To: "Victim" <victim@example.test>',
  'Subject: Account notice',
  "MIME-Version: 1.0",
  "Content-Type: text/html; charset=utf-8; boundary=X",
  "",
  "<p>Your account is in good standing.</p>",
  "--X",
  '<a href="https://evil.example/login">PHISH_LINK_MARKER</a>',
  '<script>alert("HTML_HIDDEN_MARKER")</script>',
  "--X--",
  "",
].join("\r\n");

const attachmentMessage = [
  'From: "Attacker" <attacker@example.test>',
  'To: "Victim" <victim@example.test>',
  "Subject: Invoice",
  "MIME-Version: 1.0",
  "Content-Type: multipart/mixed; boundary=OUTER",
  "",
  "--OUTER",
  'Content-Type: application/octet-stream; name="invoice.html"; boundary=X',
  'Content-Disposition: attachment; filename="invoice.html"',
  "Content-Transfer-Encoding: 7bit",
  "",
  "<p>benign prefix</p>",
  "--X",
  '<script>alert("ATTACHMENT_HIDDEN_MARKER")</script>',
  "--X--",
  "",
  "--OUTER--",
  "",
].join("\r\n");

const sumBytes = (buffer) => buffer.length;
const scan = async (raw) => {
  const parsed = await simpleParser(raw);
  const attachments = await Promise.all(
    parsed.attachments.map(async (attachment) => {
      const text = attachment.content.toString("utf8");
      return { filename: attachment.filename, bytes: attachment.content.length, text };
    }),
  );
  const html = await parsed.html;
  const htmlText = typeof html === "string" ? html : "";
  const seenMarkers = [];
  if (htmlText.includes("HTML_HIDDEN_MARKER")) seenMarkers.push("HTML_HIDDEN_MARKER");
  if (attachments.some((attachment) => attachment.text.includes("ATTACHMENT_HIDDEN_MARKER"))) {
    seenMarkers.push("ATTACHMENT_HIDDEN_MARKER");
  }
  return {
    endpoint: "/scan",
    parser: `mailparser@${mailparserVersion} (uses @zone-eu/mailsplit@${mailsplitVersion})`,
    verdict: seenMarkers.length === 0 ? "clean" : "hidden-marker-detected",
    htmlBytes: Buffer.byteLength(htmlText),
    html: htmlText,
    attachments,
    seenMarkers,
  };
};
const reference = async (raw) => {
  const parsed = await new PostalMime().parse(raw);
  const attachments = parsed.attachments.map((attachment) => {
    const text = Buffer.from(attachment.content).toString("utf8");
    return { filename: attachment.filename, bytes: Buffer.from(attachment.content).length, text };
  });
  const htmlText = parsed.html ?? "";
  const seenMarkers = [];
  if (htmlText.includes("HTML_HIDDEN_MARKER")) seenMarkers.push("HTML_HIDDEN_MARKER");
  if (attachments.some((attachment) => attachment.text.includes("ATTACHMENT_HIDDEN_MARKER"))) {
    seenMarkers.push("ATTACHMENT_HIDDEN_MARKER");
  }
  return {
    endpoint: "/reference",
    parser: `postal-mime@${postalMimeVersion}`,
    verdict: seenMarkers.length === 0 ? "clean" : "hidden-marker-detected",
    htmlBytes: Buffer.byteLength(htmlText),
    html: htmlText,
    attachments,
    seenMarkers,
  };
};

const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", async () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const handler = req.url === "/scan" ? scan : req.url === "/reference" ? reference : null;
    if (!handler || req.method !== "POST") {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    const payload = await handler(raw);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  });
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, hostAddress, resolve);
});
console.log(
  `@zone-eu/mailsplit=${mailsplitVersion} mailparser=${mailparserVersion} postal-mime=${postalMimeVersion} listening=${base}`,
);

const post = (path, body) =>
  new Promise((resolve, reject) => {
    const req = request({ host: hostAddress, port, path, method: "POST", headers: { "content-type": "message/rfc822" } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });

try {
  for (const [label, payload] of [
    ["html", htmlMessage],
    ["attachment", attachmentMessage],
  ]) {
    for (const path of ["/scan", "/reference"]) {
      const response = await post(path, payload);
      console.log(`${label} ${path} status=${response.status} body=${response.body}`);
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  console.log(`serverClosed=true totalPayloadChars=${sumBytes(Buffer.from(htmlMessage)) + sumBytes(Buffer.from(attachmentMessage))}`);
}
