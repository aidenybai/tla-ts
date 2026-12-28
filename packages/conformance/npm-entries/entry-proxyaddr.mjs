import proxyaddr from "./index.js";

export const compileTrust = (trust) => proxyaddr.compile(trust);

export const clientAddress = (trust, remote, forwarded) =>
  proxyaddr(
    { socket: { remoteAddress: remote }, headers: { "x-forwarded-for": forwarded } },
    trust,
  );
