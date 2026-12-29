import { pipe, safeParse, string, url } from "valibot";

const site = pipe(string(), url());

let address = "https://example.com/a";

export const visit = (next: "https://example.com/a" | "https://example.com/b" | "example") => {
  if (safeParse(site, next).success) address = next;
};

export const isAddressUrl = () => address !== "example" && safeParse(site, address).success;
