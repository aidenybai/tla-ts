let query = "";
let pending: string[] = [];
let shown = "";

export const type = (text: "a" | "ab") => {
  query = text;
  pending.push(text);
};

export const respond = (text: "a" | "ab") => {
  if (!pending.includes(text)) return;
  pending = pending.filter((other) => other !== text);
  shown = text;
};

export const showsLatest = () => pending.length > 0 || shown === query;
