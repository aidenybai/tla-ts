import * as React from "react";

export function Button({
  disabled,
  label,
}: Pick<React.ComponentProps<"button">, "disabled"> & { label: "save" | "send" }) {
  return <button disabled={disabled}>{disabled === true ? "off" : label}</button>;
}
