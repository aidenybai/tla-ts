import { z } from "zod";

const link = z.url();
const site = z.httpUrl();
const host = z.ipv6();
const range = z.cidrv6();

const isSplit = (schema: z.ZodType, good: string, bad: string) =>
  schema.safeParse(good).success && !schema.safeParse(bad).success;

let address =
  isSplit(link, "https://example.com/a", "a") && isSplit(site, "https://example.com/a", "a")
    ? "https://example.com/a"
    : "";
let target = isSplit(host, "::1", "a") && isSplit(range, "::1/64", "a") ? "::1" : "";

export const visit = (
  next: "https://example.com/a" | "https://example.com/b" | "ftp://example.com" | "example",
) => {
  if (link.safeParse(next).success && site.safeParse(next).success) address = next;
};

export const setTarget = (next: "::1" | "fe80::1" | "10.0.0.1") => {
  if (host.safeParse(next).success && range.safeParse(`${next}/64`).success) target = next;
};

export const isAddressUrl = () => address.startsWith("https://") && link instanceof z.ZodURL;

export const isTargetSixth = () =>
  target.includes("::") && host instanceof z.ZodIPv6 && range instanceof z.ZodCIDRv6;
