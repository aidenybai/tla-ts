import { lazy, Suspense } from "react";

const Loaded = lazy(() => Promise.resolve({ default: () => <p>loaded</p> }));

export const Page = () => (
  <Suspense fallback={<p>loading</p>}>
    <Loaded />
  </Suspense>
);
