import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

export type TlcVersion = "1.7.4" | "master";

const MANIFEST = "META-INF/MANIFEST.MF";

const END_OF_DIRECTORY_SIGNATURE = 0x06054b50;

const END_OF_DIRECTORY_SIZE = 22;

const MAX_ZIP_COMMENT_SIZE = 0xffff;

const DIRECTORY_ENTRY_SIZE = 46;

const LOCAL_HEADER_SIZE = 30;

const DEFLATED = 8;

const readBytes = (descriptor: number, start: number, length: number) => {
  const bytes = Buffer.alloc(length);
  readSync(descriptor, bytes, 0, length, start);
  return bytes;
};

const readManifest = (descriptor: number) => {
  const size = fstatSync(descriptor).size;
  const tailStart = Math.max(0, size - END_OF_DIRECTORY_SIZE - MAX_ZIP_COMMENT_SIZE);
  const tail = readBytes(descriptor, tailStart, size - tailStart);
  let end = tail.length - END_OF_DIRECTORY_SIZE;
  while (tail.readUInt32LE(end) !== END_OF_DIRECTORY_SIGNATURE) end--;
  const directory = readBytes(descriptor, tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
  for (let entry = 0; entry < directory.length;) {
    const nameLength = directory.readUInt16LE(entry + 28);
    const nameStart = entry + DIRECTORY_ENTRY_SIZE;
    if (directory.toString("latin1", nameStart, nameStart + nameLength) === MANIFEST) {
      const local = directory.readUInt32LE(entry + 42);
      const header = readBytes(descriptor, local, LOCAL_HEADER_SIZE);
      const data = readBytes(
        descriptor,
        local + LOCAL_HEADER_SIZE + header.readUInt16LE(26) + header.readUInt16LE(28),
        directory.readUInt32LE(entry + 20),
      );
      return (
        directory.readUInt16LE(entry + 10) === DEFLATED ? inflateRawSync(data) : data
      ).toString();
    }
    entry =
      nameStart +
      nameLength +
      directory.readUInt16LE(entry + 30) +
      directory.readUInt16LE(entry + 32);
  }
  return undefined;
};

export const getTlcVersion = (jar: string | undefined): TlcVersion => {
  if (jar === undefined || !existsSync(jar)) return "master";
  const descriptor = openSync(jar, "r");
  const manifest = readManifest(descriptor);
  closeSync(descriptor);
  const tag = manifest && /^X-Git-Tag: *(\S*)/m.exec(manifest)?.[1];
  return tag === "v1.7.4" ? "1.7.4" : "master";
};
