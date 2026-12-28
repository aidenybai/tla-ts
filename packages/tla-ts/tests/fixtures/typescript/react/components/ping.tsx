let pings = 0;
export const Page = () => <p>page</p>;
export const ping = () => {
  pings += 1;
};
export const neverPinged = (): boolean => pings === 0;
