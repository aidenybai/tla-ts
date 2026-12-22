import { useEffect } from "react";

let fired = "";

export const Ordered = () => {
  useEffect(() => {
    const slow = setTimeout(() => (fired += "slow "), 500);
    const quick = setTimeout(() => (fired += "quick "), 5);
    return () => {
      clearTimeout(slow);
      clearTimeout(quick);
    };
  }, []);
  return <p>ordered</p>;
};

export const quickIsFirst = (): boolean => !fired.startsWith("slow");
export const slowNeverFires = (): boolean => !fired.includes("slow");
