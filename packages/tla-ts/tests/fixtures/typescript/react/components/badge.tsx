import { useState } from "react";

export const Badge = () => {
  const [isOn] = useState(false);
  return <b>{isOn ? "on" : "off"}</b>;
};

export const plural = (count: 0 | 1 | 2) => ["none", "one", "many"][count].toUpperCase();
