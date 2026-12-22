import { useEffect, useState } from "react";

export const Fade = () => {
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <p>{isShown ? "shown" : "hidden"}</p>;
};
