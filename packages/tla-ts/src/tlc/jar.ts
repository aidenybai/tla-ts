import { fileSystem } from "../file-system";

const END_OF_DIRECTORY_SIGNATURE = 0x06054b50;

const END_OF_DIRECTORY_SIZE = 22;

const MAX_ZIP_COMMENT_SIZE = 0xffff;

const DIRECTORY_ENTRY_SIZE = 46;

const LOCAL_HEADER_SIZE = 30;

const DEFLATED = 8;

interface JarEntry {
  method: number;
  compressedSize: number;
  localHeader: number;
}

const readBytes = (descriptor: number, start: number, length: number) => {
  const bytes = Buffer.alloc(length);
  fileSystem.readSync(descriptor, bytes, 0, length, start);
  return bytes;
};

// A jar's entries by name, which its zip's central directory lists, read without the rest of the jar.
const readDirectory = (descriptor: number) => {
  const size = fileSystem.fstatSync(descriptor).size;
  const tailStart = Math.max(0, size - END_OF_DIRECTORY_SIZE - MAX_ZIP_COMMENT_SIZE);
  const tail = readBytes(descriptor, tailStart, size - tailStart);
  let end = tail.length - END_OF_DIRECTORY_SIZE;
  while (tail.readUInt32LE(end) !== END_OF_DIRECTORY_SIGNATURE) end--;
  const directory = readBytes(descriptor, tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
  const entries = new Map<string, JarEntry>();
  for (let entry = 0; entry < directory.length;) {
    const nameLength = directory.readUInt16LE(entry + 28);
    const nameStart = entry + DIRECTORY_ENTRY_SIZE;
    entries.set(directory.toString("latin1", nameStart, nameStart + nameLength), {
      method: directory.readUInt16LE(entry + 10),
      compressedSize: directory.readUInt32LE(entry + 20),
      localHeader: directory.readUInt32LE(entry + 42),
    });
    entry =
      nameStart +
      nameLength +
      directory.readUInt16LE(entry + 30) +
      directory.readUInt16LE(entry + 32);
  }
  return entries;
};

export const getJarEntryNames = (jar: string) => {
  const descriptor = fileSystem.openSync(jar, "r");
  const names = [...readDirectory(descriptor).keys()];
  fileSystem.closeSync(descriptor);
  return names;
};

// An entry's bytes, which follow its local header, inflated where the jar deflated them.
const readEntry = (descriptor: number, entry: JarEntry) => {
  const header = readBytes(descriptor, entry.localHeader, LOCAL_HEADER_SIZE);
  const data = readBytes(
    descriptor,
    entry.localHeader + LOCAL_HEADER_SIZE + header.readUInt16LE(26) + header.readUInt16LE(28),
    entry.compressedSize,
  );
  return entry.method === DEFLATED
    ? process.getBuiltinModule("node:zlib").inflateRawSync(data)
    : data;
};

export const readJarEntry = (jar: string, name: string) => {
  const descriptor = fileSystem.openSync(jar, "r");
  const entry = readDirectory(descriptor).get(name);
  const data = entry && readEntry(descriptor, entry);
  fileSystem.closeSync(descriptor);
  return data;
};
