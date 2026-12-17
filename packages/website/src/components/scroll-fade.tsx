export const ScrollFade = () => (
  <>
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-30 h-16 bg-linear-to-b from-background to-transparent"
    />
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-16 bg-linear-to-t from-background to-transparent"
    />
  </>
);
