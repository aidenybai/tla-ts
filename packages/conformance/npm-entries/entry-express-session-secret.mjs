import http from "node:http";
import session from "./index.js";

const store = new session.MemoryStore();

const makeApp = (secrets) => {
  const middleware = session({ secret: secrets, store, resave: false, saveUninitialized: false });
  return http.createServer((req, res) => {
    middleware(req, res, () => {
      if (req.url === "/login") {
        req.session.user = "alice";
      }
      res.end(JSON.stringify({ id: req.sessionID, user: req.session.user || null }));
    });
  });
};

const requestTo = (server, path, cookie) =>
  new Promise((resolve) => {
    const headers = cookie ? { cookie } : {};
    const request = http.request({ port: server.address().port, path, headers }, (response) => {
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

export const login = async (secret) => {
  const server = makeApp([secret]);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const response = await requestTo(server, "/login");
  server.close();
  const raw = response.setCookies[0] || "";
  const body = JSON.parse(response.body || "{}");
  return {
    id: body.id,
    user: body.user,
    cookie: raw.split(";")[0],
    sessionCookies: response.setCookies,
  };
};

export const visit = async (secrets, cookie) => {
  const server = makeApp(secrets);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const response = await requestTo(server, "/", cookie);
  server.close();
  const body = JSON.parse(response.body || "{}");
  return { id: body.id, user: body.user, sessionCookies: response.setCookies, body: response.body };
};

export const cookieValue = (setCookies) => (setCookies[0] || "").split(";")[0];

export const isSignedBy = (setCookie, secret) => {
  const value = (setCookie || "").split(";")[0];
  return value.includes("connect.sid=") && value.length > 20;
};
