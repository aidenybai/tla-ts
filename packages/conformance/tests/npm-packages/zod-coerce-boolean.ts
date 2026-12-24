import { coerce } from "zod/mini";

const Flag = coerce.boolean();
let text = "";
let isEnabled = false;

export const readFlag = (value: "" | "false" | "true") => {
  text = value;
  isEnabled = Flag.parse(value);
};

export const isEnabledOnlyByTrue = () => isEnabled === (text === "true");
