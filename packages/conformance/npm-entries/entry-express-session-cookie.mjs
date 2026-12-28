import http from "node:http";
import session from "./index.js";

const run = (cookieOptions) =>
  new Promise((resolve) => {
    const middleware = session({
      secret: "secret",
      resave: false,
      saveUninitialized: false,
      cookie: cookieOptions,
    });
    const server = http.createServer((req, res) => {
      middleware(req, res, () => {
        req.session.user = "alice";
        res.end(req.session.user);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const request = http.request(
        { port: server.address().port, path: "/account/login", method: "POST" },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () => {
            const setCookies = response.headers["set-cookie"] || [];
            server.close();
            resolve({ setCookies, body: Buffer.concat(chunks).toString("utf8") });
          });
        },
      );
      request.end();
    });
  });

export const login = run;
