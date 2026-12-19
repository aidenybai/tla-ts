import { type RefObject, useEffect, useState } from "react";

interface InViewOptions {
  amount: number;
  isOnce?: boolean;
  margin?: string;
}

export const useInView = (ref: RefObject<Element | null>, options: InViewOptions) => {
  const [isInView, setIsInView] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const isIntersecting = entries[entries.length - 1].isIntersecting;
        setIsInView(isIntersecting);
        if (isIntersecting && options.isOnce) observer.disconnect();
      },
      { threshold: options.amount, rootMargin: options.margin },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, options.amount, options.isOnce, options.margin]);
  return isInView;
};
