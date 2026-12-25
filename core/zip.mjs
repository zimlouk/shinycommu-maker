import { Buffer } from 'node:buffer';

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const VERSION_NEEDED = 20;
const VERSION_MADE_BY = 0x031e;
const UNIX_FILE_ATTRS = (0o100644 << 16) >>> 0;

let crcTable = null;

function getCrcTable() {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(bytes) {
  const table = getCrcTable();
  let crc = U32_MAX;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ U32_MAX) >>> 0;
}

function dosDateTime(date) {
  let year = date.getFullYear();
  if (year < 1980) year = 1980;
  else if (year > 2107) year = 2107;
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const time = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >>> 1) & 0x1f);
  const dateField = ((year - 1980) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { time, date: dateField };
}

function assertEntryName(name, index) {
  if (typeof name !== 'string' || !name.length) {
    throw new TypeError(`entries[${index}].name must be a non-empty string`);
  }
  if (/[\u0000-\u001f\u007f]/.test(name) || name.includes('\\') || name.includes(':') || name.startsWith('/')) {
    throw new TypeError(`entries[${index}].name is invalid: ${name}`);
  }
  for (const part of name.split('/')) {
    if (!part.length || part === '.' || part === '..') {
      throw new TypeError(`entries[${index}].name contains invalid segment: ${name}`);
    }
  }
}

export function createZip(entries) {
  if (!Array.isArray(entries)) throw new TypeError('createZip(entries) expects an array');
  if (entries.length > U16_MAX) throw new RangeError('Too many ZIP entries');

  const { time, date } = dosDateTime(new Date());
  const seen = new Set();
  const prepared = [];
  let offset = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || typeof entry !== 'object') throw new TypeError(`entries[${index}] must be an object`);
    const { name, data } = entry;
    assertEntryName(name, index);
    if (seen.has(name)) throw new TypeError(`duplicate entry name: ${name}`);
    seen.add(name);

    const bytes = Buffer.isBuffer(data)
      ? data
      : (data instanceof Uint8Array ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null);
    if (!bytes) throw new TypeError(`entries[${index}].data must be a Buffer or Uint8Array`);

    const nameBytes = Buffer.from(name, 'utf8');
    prepared.push({
      nameBytes,
      bytes,
      crc: crc32(bytes),
      offset,
      centralSize: CENTRAL_HEADER_SIZE + nameBytes.length,
    });
    offset += LOCAL_HEADER_SIZE + nameBytes.length + bytes.length;
  }

  let centralSize = 0;
  for (const item of prepared) centralSize += item.centralSize;
  const total = offset + centralSize + EOCD_SIZE;
  const out = Buffer.alloc(total);
  let cursor = 0;

  for (const item of prepared) {
    out.writeUInt32LE(LOCAL_SIG, cursor);
    out.writeUInt16LE(VERSION_NEEDED, cursor + 4);
    out.writeUInt16LE(FLAG_UTF8, cursor + 6);
    out.writeUInt16LE(METHOD_STORE, cursor + 8);
    out.writeUInt16LE(time, cursor + 10);
    out.writeUInt16LE(date, cursor + 12);
    out.writeUInt32LE(item.crc, cursor + 14);
    out.writeUInt32LE(item.bytes.length, cursor + 18);
    out.writeUInt32LE(item.bytes.length, cursor + 22);
    out.writeUInt16LE(item.nameBytes.length, cursor + 26);
    out.writeUInt16LE(0, cursor + 28);
    cursor += LOCAL_HEADER_SIZE;
    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.length;
    out.set(item.bytes, cursor);
    cursor += item.bytes.length;
  }

  const centralStart = cursor;
  for (const item of prepared) {
    out.writeUInt32LE(CENTRAL_SIG, cursor);
    out.writeUInt16LE(VERSION_MADE_BY, cursor + 4);
    out.writeUInt16LE(VERSION_NEEDED, cursor + 6);
    out.writeUInt16LE(FLAG_UTF8, cursor + 8);
    out.writeUInt16LE(METHOD_STORE, cursor + 10);
    out.writeUInt16LE(time, cursor + 12);
    out.writeUInt16LE(date, cursor + 14);
    out.writeUInt32LE(item.crc, cursor + 16);
    out.writeUInt32LE(item.bytes.length, cursor + 20);
    out.writeUInt32LE(item.bytes.length, cursor + 24);
    out.writeUInt16LE(item.nameBytes.length, cursor + 28);
    out.writeUInt16LE(0, cursor + 30);
    out.writeUInt16LE(0, cursor + 32);
    out.writeUInt16LE(0, cursor + 34);
    out.writeUInt16LE(0, cursor + 36);
    out.writeUInt32LE(UNIX_FILE_ATTRS, cursor + 38);
    out.writeUInt32LE(item.offset, cursor + 42);
    cursor += CENTRAL_HEADER_SIZE;
    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.length;
  }

  out.writeUInt32LE(EOCD_SIG, cursor);
  out.writeUInt16LE(0, cursor + 4);
  out.writeUInt16LE(0, cursor + 6);
  out.writeUInt16LE(prepared.length, cursor + 8);
  out.writeUInt16LE(prepared.length, cursor + 10);
  out.writeUInt32LE(centralSize, cursor + 12);
  out.writeUInt32LE(centralStart, cursor + 16);
  out.writeUInt16LE(0, cursor + 20);

  return out;
}
