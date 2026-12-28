export const store = { isDone: false };

const parts = ((strings: TemplateStringsArray) => strings)`a`;

export const wake = () => {
  setTimeout(() => (store.isDone = true), 10);
};

export const read = (page: 1): number => {
  if (!store.isDone) throw new Error("early");
  return page;
};

export const isFine = () => parts.length === 1;
