import http from "node:http";
import cookieSession from "./index.js";

const makeApp = () =>
  http.createServer((req, res) => {
    const middleware = cookieSession({ keys: ["key"], httpOnly: true });
    middleware(req, res, () => {
      if (req.url === "/login") {
        req.session.user = "alice";
        return res.end("ok");
      }
      if (req.url === "/reset") {
        req.session = {};
        return res.end("ok");
      }
      if (req.url === "/clear") {
        for (const key of Object.keys(req.session)) delete req.session[key];
        return res.end("ok");
      }
      if (req.url === "/logout") {
        req.session = null;
        return res.end("ok");
      }
      res.end(JSON.stringify(req.session));
    });
  });

const read = (app, path, cookie) =>
  new Promise((resolve) => {
    const headers = cookie ? { cookie } : {};
    const request = http.request({ port: app.address().port, path, headers }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        resolve({
          setCookies: response.headers["set-cookie"] || [],
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    request.end();
  });

export const start = async () => {
  const server = makeApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { read: (path, cookie) => read(server, path, cookie), close: () => server.close() };
};

export const cookie = (setCookies) => setCookies.map((entry) => entry.split(";")[0]).join("; ");
