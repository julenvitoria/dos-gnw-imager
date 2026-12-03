// Tests for js/fatread.js (the Extract tab): disk images made two ways, read
// back, every file compared with its source.
//   - by the page's own js/fat.js (floppy and hard disk, both cores' layouts);
//   - by mtools, an independent writer: FAT12, FAT16 and FAT32, long file
//     names, a bare volume and an MBR with two partitions.
// Run from the repo: node test/extract.mjs <scratch dir> (needs mtools).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildTree, unwrap, assignNames, makeImage } from "../js/fat.js";
import { readDisk } from "../js/fatread.js";
import { writeZip, readZip } from "../js/zip.js";

const W = path.resolve(process.argv[2] || "build/test");
fs.mkdirSync(W, { recursive: true });
let fail = 0;
const ok = (name, msg) => console.log(`ok   ${name}${msg ? ": " + msg : ""}`);
const bad = (name, msg) => { console.log(`FAIL ${name}: ${msg}`); fail = 1; };

// A source tree: [path, bytes] (a null for an empty folder)
let seed = 1;
const rnd = (n) => { const a = new Uint8Array(n); for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; a[i] = seed >>> 24; } return a; };
const SHORT = [
  ["GAME.EXE", rnd(123457)], ["DATA/LEVEL1.DAT", rnd(70000)], ["DATA/SND/MUSIC.MID", rnd(9000)],
  ["README.TXT", new TextEncoder().encode("hello\r\n")], ["ZERO.DAT", new Uint8Array(0)], ["SAVES", null],
];
const LONG = [
  ...SHORT, ["Long file name.data", rnd(4321)], ["Carpeta con nombre largo/Partida guardada 1.sav", rnd(2048)],
  ["Carpeta con nombre largo/año ñandú.txt", rnd(100)],
];

function compare(name, got, want) {
  const files = new Map(got.files.filter((f) => !f.dir).map((f) => [f.path, f.data]));
  const dirs = new Set(got.files.filter((f) => f.dir).map((f) => f.path));
  for (const [p, d] of want) {
    if (d === null) { if (!dirs.has(p)) return bad(name, `folder ${p} missing`); continue; }
    const g = files.get(p);
    if (!g) return bad(name, `${p} missing (got ${[...files.keys()].join(", ")})`);
    if (Buffer.compare(Buffer.from(g), Buffer.from(d))) return bad(name, `${p} differs`);
    files.delete(p);
  }
  if (files.size) return bad(name, `extra files: ${[...files.keys()].join(", ")}`);
  const warn = got.volumes.flatMap((v) => v.warnings);
  if (warn.length) return bad(name, `warnings: ${warn.join(", ")}`);
  ok(name, got.volumes.filter((v) => v.type).map((v) => `FAT${v.type} ${(v.bytes / 1048576).toFixed(1)} MB "${v.label}"`).join(" + "));
}

// 1. The page's own images
function pageImage(layout) {
  const files = [];
  for (const [p, d] of SHORT) files.push(d === null ? { path: p, dir: true } : { path: p, data: d, mtime: new Date(2001, 2, 3, 4, 5, 6) });
  const { root } = unwrap(buildTree(files));
  assignNames(root);
  return makeImage(root, layout, "TESTDISK").bytes;
}
for (const [name, layout] of [["page floppy 1.44 MB", { kind: "floppy", kb: 1440 }],
                              ["page floppy 2.88 MB", { kind: "floppy", kb: 2880 }],
                              ["page hard disk 64 MB", { kind: "hd", mb: 64 }],
                              ["page hard disk 8 MB", { kind: "hd", mb: 8 }]]) {
  const got = readDisk(pageImage(layout));
  compare(name, got, SHORT);
  const f = got.files.find((x) => x.path === "GAME.EXE");
  const d = new Date(f.mtime);
  if (d.getFullYear() !== 2001 || d.getMonth() !== 2 || d.getDate() !== 3 || d.getHours() !== 4 || d.getMinutes() !== 5)
    bad(name, `date ${d}`);
}

// 2. mtools images
function src(tree, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [p, d] of tree) {
    const full = path.join(dir, p);
    if (d === null) { fs.mkdirSync(full, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, d);
  }
}
const mt = (args) => execFileSync(args[0], args.slice(1), { env: { ...process.env, MTOOLS_SKIP_CHECK: "1", LANG: "C.UTF-8", LC_ALL: "C.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] });
function blank(file, bytes) { fs.writeFileSync(file, Buffer.alloc(0)); fs.truncateSync(file, bytes); }

try {
  // FAT12 floppy with long names
  let img = path.join(W, "mt-fl.img");
  blank(img, 1474560);
  { const s = path.join(W, "src"); src(LONG, s);
    mt(["mformat", "-i", img, "-f", "1440", "-v", "FLOPPY", "::"]);
    for (const n of fs.readdirSync(s)) mt(["mcopy", "-s", "-i", img, path.join(s, n), "::"]); }
  compare("mtools FAT12 floppy, long names", readDisk(new Uint8Array(fs.readFileSync(img))), LONG);

  // FAT16 superfloppy (no partition table)
  img = path.join(W, "mt-16.img");
  blank(img, 64 * 1048576);
  { const s = path.join(W, "src"); src(LONG, s);
    mt(["mformat", "-i", img, "-T", String(64 * 2048), "-h", "16", "-s", "32", "-v", "SUPER16", "::"]);
    for (const n of fs.readdirSync(s)) mt(["mcopy", "-s", "-i", img, path.join(s, n), "::"]); }
  compare("mtools FAT16 superfloppy, long names", readDisk(new Uint8Array(fs.readFileSync(img))), LONG);

  // FAT32 superfloppy
  img = path.join(W, "mt-32.img");
  blank(img, 300 * 1048576);
  { const s = path.join(W, "src"); src(LONG, s);
    mt(["mformat", "-i", img, "-F", "-T", String(300 * 2048), "-h", "16", "-s", "32", "-v", "SUPER32", "::"]);
    for (const n of fs.readdirSync(s)) mt(["mcopy", "-s", "-i", img, path.join(s, n), "::"]); }
  compare("mtools FAT32 superfloppy, long names", readDisk(new Uint8Array(fs.readFileSync(img))), LONG);

  // MBR with two partitions: FAT16 (type 06) and FAT32 (type 0C)
  img = path.join(W, "mt-mbr.img");
  const p1 = 2048, n1 = 40 * 2048, p2 = p1 + n1, n2 = 260 * 2048;
  blank(img, (p2 + n2) * 512);
  const mbr = Buffer.alloc(512);
  mbr.writeUInt8(0x06, 446 + 4); mbr.writeUInt32LE(p1, 446 + 8); mbr.writeUInt32LE(n1, 446 + 12);
  mbr.writeUInt8(0x0C, 462 + 4); mbr.writeUInt32LE(p2, 462 + 8); mbr.writeUInt32LE(n2, 462 + 12);
  mbr[510] = 0x55; mbr[511] = 0xAA;
  { const fd = fs.openSync(img, "r+"); fs.writeSync(fd, mbr, 0, 512, 0); fs.closeSync(fd); }
  const SECOND = [["SECOND/ONLY.TXT", rnd(777)], ["Otra partición.txt", rnd(55)]];
  for (const [at, n, fat, tree] of [[p1, n1, 16, SHORT], [p2, n2, 32, SECOND]]) {
    const s = path.join(W, "src"); src(tree, s);
    const spec = `${img}@@${at * 512}`;
    mt(["mformat", "-i", spec, ...(fat === 32 ? ["-F"] : []), "-T", String(n), "-h", "16", "-s", "32", "-H", String(at), "-v", `PART${fat}`, "::"]);
    for (const x of fs.readdirSync(s)) mt(["mcopy", "-s", "-i", spec, path.join(s, x), "::"]);
  }
  compare("mtools MBR, FAT16 + FAT32 partitions", readDisk(new Uint8Array(fs.readFileSync(img))),
          [...SHORT.map(([p, d]) => [`C/${p}`, d]), ...SECOND.map(([p, d]) => [`D/${p}`, d])]);

  // 3. The .zip it hands back: read it again with the page's own zip reader, and with Python
  const got = readDisk(new Uint8Array(fs.readFileSync(path.join(W, "mt-fl.img"))));
  const zip = Buffer.from(await writeZip(got.files).arrayBuffer());
  fs.writeFileSync(path.join(W, "out.zip"), zip);
  const back = await readZip(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.length));
  const z = { volumes: [{ warnings: [] }], files: back.map((f) => ({ ...f, path: f.path.replace(/\/$/, "") })) };
  compare("the .zip, read back by js/zip.js", z, LONG);
  const py = execFileSync("python3", ["-c", `
import zipfile,sys
z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
print(len(z.namelist()), z.getinfo('GAME.EXE').date_time[0] >= 1980, 'SAVES/' in z.namelist())`, path.join(W, "out.zip")]).toString().trim();
  py === "12 True True" ? ok("the .zip, checked by Python's zipfile", py) : bad("the .zip, Python", py);

  // 4. Not a FAT disk
  try { readDisk(new Uint8Array(4096)); bad("not a disk", "no error"); } catch (e) { e.code === "disk_not_fat" ? ok("not a disk: refused") : bad("not a disk", String(e)); }
} catch (e) {
  bad("mtools", (e.stderr?.toString() || "") + e.message);
}
process.exit(fail);
