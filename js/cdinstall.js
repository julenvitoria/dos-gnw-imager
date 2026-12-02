// "Install from CD": DOSBox in the page (js-dos 8, from jsDelivr, loaded only
// when this is used), the CD image as D: and an empty C:, so the user runs the
// game's own installer; afterwards everything it wrote under C: comes back as
// the game's files. No DOM besides the element the player is given.
//
// js-dos keeps its drives in memory: the whole image is copied into the page
// (about twice its size at the peak), which a desktop browser holds for a CD
// but a phone may not.

import { writeZip } from "./zip.js";

const JSDOS = "https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/";
const MARK = "_IMAGER_.TXT";            // keeps C: in the bundle; dropped on the way back

let loading = null;
function loadJsDos() {
  if (window.Dos) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = JSDOS + "js-dos.css";
    document.head.append(css);
    const js = document.createElement("script");
    js.src = JSDOS + "js-dos.js";
    js.onload = resolve;
    js.onerror = () => { loading = null; reject(new Error("js-dos")); };
    document.head.append(js);
  });
  return loading;
}

// The CD files the user picked -> what goes into the emulator. DOSBox's file
// system is case-sensitive and a .cue names its .bin, so the images get plain
// names inside (cd.iso, or cd.cue + cd0.bin...) and the .cue is rewritten to
// match. Returns { image (the name the .cfg will use), entries, mount }.
export async function cdEntries(files) {
  const iso = files.find((f) => /\.iso$/i.test(f.name));
  const cue = files.find((f) => /\.cue$/i.test(f.name));
  const own = async (f) => new Uint8Array(await f.arrayBuffer());   // owns its buffer
  if (cue) {
    let text = await cue.text();
    const entries = [];
    let i = 0;
    for (const m of [...text.matchAll(/^(\s*FILE\s+)(?:"([^"]+)"|(\S+))/gim)]) {
      const want = (m[2] || m[3]).split(/[\\/]/).pop().toLowerCase();
      const bin = files.find((f) => f.name.toLowerCase() === want);
      if (!bin) throw Object.assign(new Error(want), { code: "cd_missing_bin" });
      const inner = `cd${i++}.bin`;
      entries.push({ path: inner, contents: await own(bin) });
      text = text.replace(m[0], `${m[1]}"${inner}"`);
    }
    entries.push({ path: "cd.cue", contents: new TextEncoder().encode(text) });
    return { image: cue.name, entries, mount: "imgmount d cd.cue -t iso" };
  }
  if (iso) return { image: iso.name, entries: [{ path: "cd.iso", contents: await own(iso) }],
                    mount: "imgmount d cd.iso -t iso" };
  throw Object.assign(new Error("no image"), { code: "cd_no_image" });
}

// What an installer set up for the PC it ran on, changed to what the console
// has. LucasArts' iMUSE setup (Dark Forces) picks FM4.MDR, the OPL3 driver,
// for any Sound Blaster 16 -- and the DosAT core's FM chip is an OPL2, so the
// music would come out wrong: FM2.MDR is the OPL2 driver. IMUSE.INI starts
// with the music driver's name in a 14-byte field.
function fixup(name, data) {
  if (name.toUpperCase() === "IMUSE.INI" && data.length > 14
      && new TextDecoder().decode(data.subarray(0, 8)) === "FM4.MDR\0") {
    data = new Uint8Array(data);
    data.set(new TextEncoder().encode("FM2.MDR"), 0);
  }
  return data;
}

// Start DOSBox in `el`. Resolves to { read(), stop() } once it is running.
export async function startInstall(el, cd) {
  await loadJsDos();
  const conf = [
    "[sdl]", "autolock=false", "",
    "[dosbox]", "memsize=16", "",
    "[cpu]", "core=auto", "cputype=auto", "cycles=max", "",
    // The console's sound hardware, so an installer that detects or sets up
    // the sound card (iMUSE, SETSOUND...) writes what the DosAT core really
    // has: SB16 at A220 I5 D1 H5, OPL2 FM, and no MPU-401 -- with one, Dark
    // Forces' setup picks General MIDI and the console plays no music.
    "[sblaster]", "sbtype=sb16", "sbbase=220", "irq=5", "dma=1", "hdma=5", "oplmode=opl2", "",
    "[midi]", "mpu401=none", "",
    "[autoexec]", "@echo off", "mount c c", cd.mount, "d:", "dir /w", "",
  ].join("\n");
  // Directory entries first: js-dos's unzip does not create a missing parent.
  const bundle = writeZip([
    { path: ".jsdos/", data: new Uint8Array(0) },
    { path: "c/", data: new Uint8Array(0) },
    { path: ".jsdos/dosbox.conf", data: new TextEncoder().encode(conf) },
    { path: `c/${MARK}`, data: new TextEncoder().encode("dos-gnw-imager\r\n") },
  ]);
  let ci = null, ready;
  const ciReady = new Promise((r) => { ready = r; });
  const dos = window.Dos(el, {
    pathPrefix: JSDOS + "emulators/",
    url: URL.createObjectURL(bundle),
    initFs: cd.entries,
    backend: "dosbox",
    backendLocked: true,
    autoStart: true,
    noCloud: true,
    fsChanges: { local: false },
    onEvent: (ev, arg) => { if (ev === "ci-ready") { ci = arg; ready(arg); } },
  });
  await ciReady;
  return {
    // Everything under C:, as [{ path, data, mtime }] with DOS paths relative
    // to C:\ -- the shape the rest of the page takes from a folder or a .zip.
    async read() {
      ci.pause();
      const root = await ci.fsTree();
      const c = (root.nodes || []).find((n) => n.name === "c" && n.nodes);
      const out = [];
      const now = Date.now();
      async function walk(node, path, rel) {
        for (const n of node.nodes) {
          const p = `${path}/${n.name}`, r = rel ? `${rel}/${n.name}` : n.name;
          if (n.nodes) { out.push({ path: r, dir: true, mtime: now }); await walk(n, p, r); }
          else if (r !== MARK) out.push({ path: r, data: fixup(n.name, await ci.fsReadFile(p)), mtime: now });
        }
      }
      if (c) await walk(c, "c", "");
      return out;
    },
    async stop() { try { await dos.stop(); } catch { /* already gone */ } el.textContent = ""; },
  };
}
