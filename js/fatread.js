// Reading a disk image: the other way round from fat.js. A floppy or a hard
// disk (.dsk, .img, .ima...) in, its files out, with their folders and dates.
//
// Reads FAT12, FAT16 and FAT32, a bare volume (a floppy, or a "superfloppy"
// hard disk) or an MBR with one or more FAT partitions. Long file names
// (VFAT) are used when the image has them and their checksum matches;
// otherwise the 8.3 name, with DOS's characters (code page 437).

export class DiskError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const CP437_HI =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
function cp437(bytes) {
  let s = "";
  for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : CP437_HI[b - 0x80];
  return s;
}

const FAT_TYPES = new Set([0x01, 0x04, 0x06, 0x0B, 0x0C, 0x0E, 0x11, 0x14, 0x16, 0x1B, 0x1C, 0x1E]);

// Does the sector at `off` look like a FAT boot sector (a BPB)?
function isBpb(u8, off) {
  if (off + 512 > u8.length) return false;
  const v = new DataView(u8.buffer, u8.byteOffset + off, 512);
  const bps = v.getUint16(11, true), spc = v.getUint8(13), nfats = v.getUint8(16);
  const jmp = u8[off] === 0xEB || u8[off] === 0xE9;
  return jmp && [512, 1024, 2048, 4096].includes(bps) && spc > 0 && (spc & (spc - 1)) === 0 &&
         nfats >= 1 && nfats <= 2 && v.getUint16(14, true) >= 1;
}

// The FAT volumes in an image: [{ offset, size }].
export function findVolumes(u8) {
  if (u8.length < 512) throw new DiskError("disk_small");
  if (isBpb(u8, 0)) return [{ offset: 0, size: u8.length }];
  if (u8[510] === 0x55 && u8[511] === 0xAA) {
    const v = new DataView(u8.buffer, u8.byteOffset, 512);
    const vols = [];
    for (let i = 0; i < 4; i++) {
      const e = 446 + i * 16;
      const type = u8[e + 4], lba = v.getUint32(e + 8, true), count = v.getUint32(e + 12, true);
      if (!type || !count) continue;
      if (type === 0x05 || type === 0x0F) continue;          // (extended partitions: not read)
      const off = lba * 512;
      if (FAT_TYPES.has(type) || isBpb(u8, off)) {
        if (!isBpb(u8, off)) continue;
        vols.push({ offset: off, size: Math.min(count * 512, u8.length - off) });
      }
    }
    if (vols.length) return vols;
  }
  throw new DiskError("disk_not_fat");
}

function volume(u8, offset) {
  const v = new DataView(u8.buffer, u8.byteOffset + offset);
  const bps = v.getUint16(11, true), spc = v.getUint8(13), reserved = v.getUint16(14, true);
  const nfats = v.getUint8(16), rootEntries = v.getUint16(17, true);
  const total = v.getUint16(19, true) || v.getUint32(32, true);
  const fatSize = v.getUint16(22, true) || v.getUint32(36, true);
  const rootSectors = Math.ceil(rootEntries * 32 / bps);
  const dataStart = reserved + nfats * fatSize + rootSectors;
  const clusters = Math.floor((total - dataStart) / spc);
  if (!total || !fatSize || clusters < 1) throw new DiskError("disk_not_fat");
  const type = clusters < 4085 ? 12 : clusters < 65525 ? 16 : 32;
  const labelAt = type === 32 ? 71 : 43;
  const sig = type === 32 ? u8[offset + 66] : u8[offset + 38];
  const bpbLabel = sig === 0x29 ? cp437(u8.subarray(offset + labelAt, offset + labelAt + 11)).trim() : "";
  return {
    u8, offset, bps, spc, type, clusters,
    fat: offset + reserved * bps,
    root: offset + (reserved + nfats * fatSize) * bps, rootEntries,
    rootCluster: type === 32 ? v.getUint32(44, true) : 0,
    data: offset + dataStart * bps,
    clusterBytes: bps * spc,
    bytes: total * bps,
    label: bpbLabel === "NO NAME" ? "" : bpbLabel,
  };
}

function next(vol, c) {
  const { u8, fat } = vol;
  if (vol.type === 12) {
    const at = fat + c + (c >> 1);
    const w = u8[at] | (u8[at + 1] << 8);
    return c & 1 ? w >> 4 : w & 0xFFF;
  }
  if (vol.type === 16) return u8[fat + c * 2] | (u8[fat + c * 2 + 1] << 8);
  const at = fat + c * 4;
  return (u8[at] | (u8[at + 1] << 8) | (u8[at + 2] << 16) | (u8[at + 3] << 24)) & 0x0FFFFFFF;
}

// The clusters of a chain, stopping at its end, at a bad link or at a loop.
function chain(vol, first) {
  const out = [], seen = new Set();
  const end = vol.type === 12 ? 0xFF8 : vol.type === 16 ? 0xFFF8 : 0x0FFFFFF8;
  let c = first;
  while (c >= 2 && c < vol.clusters + 2 && !seen.has(c)) {
    seen.add(c);
    out.push(c);
    const n = next(vol, c);
    if (n >= end) return { clusters: out, ok: true };
    c = n;
  }
  return { clusters: out, ok: false };
}

function readChain(vol, first, size) {
  const { clusters, ok } = chain(vol, first);
  const want = size ?? clusters.length * vol.clusterBytes;
  const out = new Uint8Array(Math.min(want, clusters.length * vol.clusterBytes));
  let pos = 0;
  for (const c of clusters) {
    if (pos >= out.length) break;
    const at = vol.data + (c - 2) * vol.clusterBytes;
    const n = Math.min(vol.clusterBytes, out.length - pos);
    if (at + n > vol.u8.length) break;
    out.set(vol.u8.subarray(at, at + n), pos);
    pos += n;
  }
  return { data: out, complete: ok && out.length === want };
}

function lfnChecksum(raw) {
  let s = 0;
  for (let i = 0; i < 11; i++) s = (((s & 1) << 7) | (s >> 1)) + raw[i] & 0xFF;
  return s;
}

function dosDate(date, time) {
  if (!date) return undefined;
  const d = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31,
                     time >> 11, (time >> 5) & 63, (time & 31) * 2);
  return isNaN(d) ? undefined : d.getTime();
}

// The entries of one directory, given its raw bytes.
function entries(buf) {
  const out = [];
  let lfn = [], lfnSum = -1;
  for (let i = 0; i + 32 <= buf.length; i += 32) {
    const e = buf.subarray(i, i + 32);
    if (e[0] === 0) break;
    if (e[0] === 0xE5) { lfn = []; continue; }
    const attr = e[11];
    if (attr === 0x0F) {
      if (e[0] & 0x40) { lfn = []; lfnSum = e[13]; }
      let part = "";
      for (const at of [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30]) {
        const ch = e[at] | (e[at + 1] << 8);
        if (ch === 0 || ch === 0xFFFF) break;
        part += String.fromCharCode(ch);
      }
      lfn[(e[0] & 0x1F) - 1] = part;
      continue;
    }
    const raw = e.slice(0, 11);
    if (raw[0] === 0x05) raw[0] = 0xE5;
    const long = lfn.length && lfnSum === lfnChecksum(e) && !lfn.includes(undefined) ? lfn.join("") : "";
    lfn = [];
    if (attr & 0x08) { if (!(attr & 0x10)) out.push({ label: cp437(raw).trim() }); continue; }
    const base = cp437(raw.subarray(0, 8)).trimEnd(), ext = cp437(raw.subarray(8, 11)).trimEnd();
    const short = ext ? `${base}.${ext}` : base;
    if (short === "." || short === "..") continue;
    const v = new DataView(e.buffer, e.byteOffset, 32);
    out.push({
      name: long || short,
      dir: !!(attr & 0x10),
      cluster: (v.getUint16(20, true) << 16) | v.getUint16(26, true),
      size: v.getUint32(28, true),
      mtime: dosDate(v.getUint16(24, true), v.getUint16(22, true)),
    });
  }
  return out;
}

// Names a ZIP and the user's computer can take: no slashes or control
// characters, and not twice the same in one folder.
function safeName(name, taken) {
  let n = name.replace(/[\\/:*?"<>|\x00-\x1F]/g, "_").replace(/[. ]+$/, "") || "_";
  const k = () => n.toLowerCase();
  if (taken.has(k())) {
    const dot = n.lastIndexOf(".");
    const [b, x] = dot > 0 ? [n.slice(0, dot), n.slice(dot)] : [n, ""];
    let i = 2;
    while (taken.has(`${b}_${i}${x}`.toLowerCase())) i++;
    n = `${b}_${i}${x}`;
  }
  taken.add(k());
  return n;
}

function readVolume(u8, offset, prefix, out) {
  const vol = volume(u8, offset);
  let label = vol.label;
  const warnings = [];
  const walk = (raw, path, depth) => {
    const taken = new Set();
    for (const e of entries(raw)) {
      if (e.label !== undefined) { if (!path && e.label) label = e.label; continue; }
      const name = safeName(e.name, taken);
      const p = prefix + path + name;
      if (e.dir) {
        out.push({ path: p, dir: true, mtime: e.mtime });
        if (depth > 32 || e.cluster < 2) continue;
        walk(readChain(vol, e.cluster).data, path + name + "/", depth + 1);
      } else if (!e.size) {
        out.push({ path: p, data: new Uint8Array(0), mtime: e.mtime });
      } else {
        const r = readChain(vol, e.cluster, e.size);
        if (!r.complete) warnings.push(p);
        out.push({ path: p, data: r.data, mtime: e.mtime });
      }
    }
  };
  const root = vol.type === 32
    ? readChain(vol, vol.rootCluster).data
    : u8.subarray(vol.root, vol.root + vol.rootEntries * 32);
  walk(root, "", 0);
  return { type: vol.type, bytes: vol.bytes, label, warnings };
}

// An image -> { volumes: [{ type, bytes, label, warnings }], files: [{ path, data?, dir?, mtime }],
// partitioned }. With more than one partition each one is a folder: C, D...
export function readDisk(u8) {
  const vols = findVolumes(u8);
  const files = [], volumes = [];
  vols.forEach((v, i) => {
    const prefix = vols.length > 1 ? `${String.fromCharCode(67 + i)}/` : "";
    if (prefix) files.push({ path: prefix.slice(0, -1), dir: true });
    volumes.push(readVolume(u8, v.offset, prefix, files));
  });
  return { volumes, files, partitioned: vols[0].offset > 0 };
}
