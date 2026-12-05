// Node defines process.mainModule only where a CommonJS module is the entry, which the CLI's isn't.
const ENTRY_KEYS = ["mainModule"];

export const listProcessKeys = () => {
  const keys = new Set(ENTRY_KEYS);
  for (
    let object: object | null = process;
    object !== null;
    object = Object.getPrototypeOf(object)
  ) {
    for (const key of Object.getOwnPropertyNames(object)) keys.add(key);
  }
  return [...keys];
};
