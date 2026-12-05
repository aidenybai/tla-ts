import * as React from "react";

export function Button({ disabled }: Pick<React.ComponentProps<"button">, "disabled">) {
  return <button disabled={disabled}>{disabled === true ? "off" : "on"}</button>;
}
