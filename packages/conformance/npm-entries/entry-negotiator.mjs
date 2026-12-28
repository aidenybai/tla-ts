import Negotiator from "./index.js";

export const negotiate = (header, provided) => {
  const negotiator = new Negotiator({ headers: { accept: header } });
  return negotiator.mediaTypes(provided);
};
