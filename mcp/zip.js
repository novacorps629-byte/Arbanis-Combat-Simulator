// Writes a zip file, because Node can only compress and an installer for Claude desktop is a zip.
// The same files always give the same zip, byte for byte.

import { crc32, deflateRawSync } from 'node:zlib';

/** 1 January 1980, the first day a zip can have, as a zip writes it. */
const DATE = 0x21;
const UTF8 = 0x800;

/**
 * @param {Map<string, Buffer>} files by name, with "/" between folders
 * @returns {Buffer}
 */
export function zip(files) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const called = Buffer.from(name);
    const packed = deflateRawSync(data, { level: 9 });
    // What both the entry itself and the list at the end say about it.
    const about = Buffer.alloc(26);
    [20, UTF8, 8, 0, DATE].forEach((value, i) => about.writeUInt16LE(value, 2 * i));
    [crc32(data), packed.length, data.length].forEach((value, i) => about.writeUInt32LE(value, 10 + 4 * i));
    about.writeUInt16LE(called.length, 22);
    parts.push(Buffer.from('PK\x03\x04'), about, called, packed);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    list.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), about, rest, called);
    at += 4 + about.length + called.length + packed.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.size, 4);
  end.writeUInt16LE(files.size, 6);
  end.writeUInt32LE(directory.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, directory, Buffer.from('PK\x05\x06'), end]);
}
