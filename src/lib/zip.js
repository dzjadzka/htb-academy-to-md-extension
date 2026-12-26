const textEncoder = new TextEncoder();

// Precomputed CRC-32 table (IEEE 802.3 polynomial 0xEDB88320)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Compute CRC-32 checksum of a Uint8Array.
 * @internal
 * @param {Uint8Array} bytes
 * @returns {number} unsigned 32-bit CRC
 */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Convert a JS Date to DOS time/date packed 16-bit integers.
 * @param {Date} date
 * @returns {{ dosTime: number, dosDate: number }}
 */
function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Concatenate an array of Uint8Arrays into a single Uint8Array.
 * @param {Uint8Array[]} chunks
 * @returns {Uint8Array}
 */
function concatBytes(chunks) {
  let total = 0;
  for (const c of chunks) {
    total += c.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Build a standard STORE (method 0) ZIP archive with UTF-8 filenames (flag 0x0800).
 * No external dependencies; works identically in browsers, service workers, and Node.js.
 *
 * @param {Array<{ name: string, data: Uint8Array | string }>} entries
 * @param {Date} [mtime]
 * @returns {Uint8Array}
 */
export function buildZip(entries, mtime = new Date()) {
  const { dosTime, dosDate } = toDosDateTime(mtime);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    // Normalize path separators to forward slashes and strip leading slashes
    const normalizedName = String(entry.name).replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBytes = textEncoder.encode(normalizedName);
    const dataBytes =
      entry.data instanceof Uint8Array
        ? entry.data
        : textEncoder.encode(String(entry.data ?? ""));
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30);
    const lhv = new DataView(localHeader.buffer);
    lhv.setUint32(0, 0x04034b50, true); // Signature
    lhv.setUint16(4, 20, true);         // Version needed (2.0)
    lhv.setUint16(6, 0x0800, true);     // General purpose bit flag (UTF-8)
    lhv.setUint16(8, 0, true);          // Compression method: STORE (0)
    lhv.setUint16(10, dosTime, true);   // Last mod file time
    lhv.setUint16(12, dosDate, true);   // Last mod file date
    lhv.setUint32(14, checksum, true);  // CRC-32
    lhv.setUint32(18, size, true);      // Compressed size
    lhv.setUint32(22, size, true);      // Uncompressed size
    lhv.setUint16(26, nameBytes.length, true); // Filename length
    lhv.setUint16(28, 0, true);         // Extra field length

    localParts.push(localHeader, nameBytes, dataBytes);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46);
    const chv = new DataView(centralHeader.buffer);
    chv.setUint32(0, 0x02014b50, true); // Signature
    chv.setUint16(4, 20, true);         // Version made by
    chv.setUint16(6, 20, true);         // Version needed (2.0)
    chv.setUint16(8, 0x0800, true);     // General purpose bit flag (UTF-8)
    chv.setUint16(10, 0, true);         // Compression method: STORE (0)
    chv.setUint16(12, dosTime, true);   // Last mod file time
    chv.setUint16(14, dosDate, true);   // Last mod file date
    chv.setUint32(16, checksum, true);  // CRC-32
    chv.setUint32(20, size, true);      // Compressed size
    chv.setUint32(24, size, true);      // Uncompressed size
    chv.setUint16(28, nameBytes.length, true); // Filename length
    chv.setUint16(30, 0, true);         // Extra field length
    chv.setUint16(32, 0, true);         // File comment length
    chv.setUint16(34, 0, true);         // Disk number start
    chv.setUint16(36, 0, true);         // Internal file attributes
    chv.setUint32(38, 0, true);         // External file attributes
    chv.setUint32(42, offset, true);    // Relative offset of local header

    centralParts.push(centralHeader, nameBytes);

    offset += localHeader.length + nameBytes.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const p of centralParts) {
    centralSize += p.length;
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);         // Signature
  ev.setUint16(4, 0, true);                  // Number of this disk
  ev.setUint16(6, 0, true);                  // Disk where central directory starts
  ev.setUint16(8, entries.length, true);     // Entries on this disk
  ev.setUint16(10, entries.length, true);    // Total entries
  ev.setUint32(12, centralSize, true);       // Size of central directory
  ev.setUint32(16, offset, true);            // Offset of start of central directory
  ev.setUint16(20, 0, true);                 // Comment length

  return concatBytes([...localParts, ...centralParts, eocd]);
}
