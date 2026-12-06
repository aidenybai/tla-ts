export const Gate = ({ mode }: { mode: "open" | "closed" }) => {
  if (mode === "closed") throw new Error("the gate is closed");
  return <p>{mode}</p>;
};
