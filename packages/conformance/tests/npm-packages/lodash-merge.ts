import merge from "lodash-es/merge.js";

let settings = { theme: { color: "red", size: 1 }, tags: ["first", "second"] };
let color = "red";
let size = 1;
let firstTag = "first";

export const setColor = (value: "red" | "blue") => {
  color = value;
  settings = merge({}, settings, { theme: { color } });
};

export const setSize = (value: 1 | 2) => {
  size = value;
  settings = merge({}, settings, { theme: { size } });
};

export const setFirstTag = (value: "first" | "new") => {
  firstTag = value;
  settings = merge({}, settings, { tags: [firstTag] });
};

export const isEverySettingKept = () =>
  settings.theme.color === color &&
  settings.theme.size === size &&
  settings.tags.join() === `${firstTag},second`;
