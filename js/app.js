// The page: tabs, language, reading a folder or a .zip, the form, downloads.
import { LANGS, initialLang, saveLang, setLang, t, applyTexts, fmtSize } from "./i18n.js";
import { readZip, writeZip, ZipError } from "./zip.js";
import { readDisk } from "./fatread.js";
import { cdEntries, startInstall } from "./cdinstall.js";
import { loadGame, programs, prepare, build, CORES, keyNames, normKey, treeStats, xtGameDrive, findCd } from "./games.js";

const $ = (id) => document.getElementById(id);
const state = {
  core: "dosat",                 // DosAT is the first tab and the default
  tab: "dosat",                  // the tab shown: a core, "extract" or "tools"
  game: null,                    // { root, top, name }
  progs: [],
  keys: {},                      // the game's keys: the same for both tabs
  console: loadConsole(),        // "mario" or "zelda": Zelda adds START and SELECT
  prep: null,
  cd: [],                        // the CD image's files that came with the game: [{ name, file | data }]
};

// ------------------------------------------------------------ language
const langSel = $("lang");
for (const [code, label] of Object.entries(LANGS)) langSel.add(new Option(label, code));
function useLang(code) {
  setLang(code);
  langSel.value = code;
  applyTexts();
  showConsole();
  showCoreLink();
  renderPad();
  refresh();
}
langSel.addEventListener("change", () => { saveLang(langSel.value); useLang(langSel.value); });

// ------------------------------------------------------------ console
const ZELDA_ONLY = ["start", "select"];
const CONSOLE_KEY = "dos-gnw-imager.console";
function loadConsole() {
  try { const c = localStorage.getItem(CONSOLE_KEY); if (c === "mario" || c === "zelda") return c; } catch { /* default */ }
  return "zelda";
}
for (const btn of document.querySelectorAll("[data-console]")) {
  btn.addEventListener("click", () => {
    state.console = btn.dataset.console;
    try { localStorage.setItem(CONSOLE_KEY, state.console); } catch { /* not remembered */ }
    showConsole();
    renderPad();
    refresh();
  });
}
function showConsole() {
  for (const btn of document.querySelectorAll("[data-console]"))
    btn.setAttribute("aria-checked", String(btn.dataset.console === state.console));
  $("console-help").textContent = t(`console_help_${state.console}`);
}

// ------------------------------------------------------------ tabs
for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => selectCore(tab.dataset.core));
  tab.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const order = ["dosat", "dosxt", "extract", "tools"];
      const i = order.indexOf(tab.dataset.core) + (e.key === "ArrowRight" ? 1 : -1);
      const next = order[(i + order.length) % order.length];
      selectCore(next); $(`tab-${next}`).focus();
    }
  });
}
// One logo per tab: the console's screen shows the core's icon from the
// retro-go menu (DosAT a 3.5" floppy, DosXT a 5.25" one, from each core's
// src/assets/pad.png) or an open book (the guides tab, "tools" in the code). The
// browser tab's icon follows.
for (const k of ["dosxt", "extract", "tools"]) new Image().src = `img/logo-${k}.svg`;   // no flash on first switch
function showLogo(core) {
  const src = `img/logo-${core}.svg`;
  $("logo").src = src;
  $("favicon").href = src;
}

function selectCore(core) {
  for (const tab of document.querySelectorAll(".tab")) tab.setAttribute("aria-selected", String(tab.dataset.core === core));
  showLogo(core);
  showCoreLink(core);
  // The tools tab is a list of links: it hides the game and its steps and
  // keeps the core (and the loaded game) for when a core tab comes back.
  // So is the extract tab, which has its own drop zone.
  state.tab = core;
  const other = core === "tools" || core === "extract";
  $("tools").hidden = core !== "tools";
  $("extract").hidden = core !== "extract";
  $("s-game").hidden = other;
  $("steps").hidden = other || !state.game;
  if (other) return;
  state.core = core;
  for (const el of document.querySelectorAll("[data-only]")) el.hidden = el.dataset.only !== core;
  fillLayouts();
  renderPad();
  refresh();
}

// ------------------------------------------------------------ input
const drop = $("drop");
$("pick-folder").addEventListener("click", () => $("in-folder").click());
$("pick-zip").addEventListener("click", () => $("in-zip").click());
$("change").addEventListener("click", () => { resetGame(); drop.focus(); });
drop.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === drop) $("in-folder").click(); });

$("in-folder").addEventListener("change", async (e) => {
  const list = [...e.target.files];
  e.target.value = "";
  if (!list.length) return;
  await loadFromFiles(list.map((f) => ({ file: f, path: f.webkitRelativePath || f.name })),
                      (list[0].webkitRelativePath || "").split("/")[0]);
});
$("in-zip").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) await loadZip(f);
});

for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); });
for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("is-over"));
// Let a drop anywhere on the page work, but never let the browser open the file.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  if (drop.contains(e.target) || exDrop.contains(e.target)) return;
  if (state.tab === "extract") return exHandleDrop(e);
  if (state.tab !== "tools") handleDrop(e);
});
drop.addEventListener("drop", (e) => { e.preventDefault(); handleDrop(e); });

async function handleDrop(e) {
  // a disk image alone goes to the extract tab
  const one = e.dataTransfer?.files?.length === 1 ? e.dataTransfer.files[0] : null;
  if (one && DISK_EXT.test(one.name)) { selectCore("extract"); return loadDisk(one); }
  const items = [...(e.dataTransfer?.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (items.length === 1 && items[0].isFile && /\.zip$/i.test(items[0].name)) {
    return loadZip(await entryFile(items[0]));
  }
  if (!items.length) {
    const f = e.dataTransfer?.files?.[0];
    if (f && /\.zip$/i.test(f.name)) return loadZip(f);
    return;
  }
  status(t("loading"));
  const out = [];
  for (const it of items) await walkEntry(it, "", out);
  const name = items.length === 1 && items[0].isDirectory ? items[0].name : "GAME";
  await loadFromFiles(out, name);
}

function entryFile(entry) { return new Promise((res, rej) => entry.file(res, rej)); }
async function walkEntry(entry, prefix, out) {
  const path = prefix + entry.name;
  if (entry.isFile) { out.push({ file: await entryFile(entry), path }); return; }
  out.push({ dir: true, path });
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) await walkEntry(e, path + "/", out);
  }
}

async function loadFromFiles(list, name) {
  status(t("loading"));
  try {
    // A CD image is not read now (it can be 700 MB): only its .cue, to see
    // which .bin it names. It is read on download, straight into the .zip.
    for (const it of list) if (!it.dir && /\.cue$/i.test(it.path)) it.text = await it.file.text();
    const cd = findCd(list);
    const skip = new Set(cd ? cd.parts : []);
    const files = [];
    for (const it of list) {
      if (it.dir) { files.push({ path: it.path, dir: true }); continue; }
      if (skip.has(it.path)) continue;
      files.push({ path: it.path, data: new Uint8Array(await it.file.arrayBuffer()), mtime: it.file.lastModified });
    }
    setGame(files, name, cd, list.filter((it) => skip.has(it.path)).map((it) => ({ name: it.path.split("/").pop(), file: it.file })));
  } catch (err) {
    status(String(err.message || err), true);
  }
}

async function loadZip(file) {
  status(t("loading"));
  try {
    const all = await readZip(await file.arrayBuffer(), (n, total) => status(`${t("loading")} ${n}/${total}`));
    for (const f of all) if (!f.dir && /\.cue$/i.test(f.path)) f.text = new TextDecoder().decode(f.data);
    const cd = findCd(all);
    const skip = new Set(cd ? cd.parts : []);
    setGame(all.filter((f) => !skip.has(f.path)), file.name.replace(/\.zip$/i, ""), cd,
            all.filter((f) => skip.has(f.path)).map((f) => ({ name: f.path.split("/").pop(), data: f.data })));
  } catch (err) {
    const why = err instanceof ZipError ? t(`err_${err.code}`) : String(err.message || err);
    status(t("err_zip", { why }), true);
  }
}

function setGame(files, fallbackName, cd = null, cdFiles = [], keepRoot = false) {
  if (!files.some((f) => !f.dir)) { status(t("err_empty"), true); return; }
  state.cd = cdFiles;
  $("o-cd").value = cd ? cd.image : "";
  const game = loadGame(files, fallbackName, keepRoot);
  if (!game.root.children.length) { status(t("err_empty"), true); return; }
  state.game = game;
  state.progs = programs(game.root, game.name);
  $("o-name").value = game.name;
  fillPrograms();
  presetFromAutoexec();
  status("");
  drop.hidden = true;
  $("loaded").hidden = false;
  $("steps").hidden = false;
  const st = treeStats(game.root);
  $("game-title").textContent = game.top || fallbackName || game.name;
  $("game-stats").textContent = t("loaded_files", { files: st.files, size: fmtSize(st.bytes) });
  fillLayouts();
  refresh();
}

// ------------------------------------------------------------ extract
// A disk image in, its files out: a .zip, or straight into a core's tab to
// make a new disk from them.
const DISK_EXT = /\.(dsk|img|ima|vfd|flp|hdd|raw)$/i;
const exDrop = $("ex-drop");
let extracted = null;
function exStatus(msg, isError = false) {
  const el = $("ex-status");
  el.hidden = !msg;
  el.textContent = msg || "";
  el.classList.toggle("is-error", isError);
}
$("ex-pick").addEventListener("click", () => $("ex-in").click());
exDrop.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === exDrop) $("ex-in").click(); });
$("ex-in").addEventListener("change", (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) loadDisk(f);
});
for (const ev of ["dragenter", "dragover"]) exDrop.addEventListener(ev, (e) => { e.preventDefault(); exDrop.classList.add("is-over"); });
for (const ev of ["dragleave", "drop"]) exDrop.addEventListener(ev, () => exDrop.classList.remove("is-over"));
exDrop.addEventListener("drop", (e) => { e.preventDefault(); exHandleDrop(e); });
function exHandleDrop(e) {
  const f = e.dataTransfer?.files?.[0];
  if (f) loadDisk(f);
}

async function loadDisk(file) {
  exStatus(t("loading"));
  try {
    const disk = readDisk(new Uint8Array(await file.arrayBuffer()));
    if (!disk.files.some((f) => !f.dir)) { exStatus(t("err_empty"), true); return; }
    extracted = { ...disk, name: file.name.replace(/\.[^.]*$/, "") || "disk" };
    showDisk();
  } catch (err) {
    exStatus(err.code ? t(`err_${err.code}`) : String(err.message || err), true);
  }
}

function showDisk() {
  const d = extracted;
  const files = d.files.filter((f) => !f.dir);
  const bytes = files.reduce((n, f) => n + f.data.length, 0);
  const v = d.volumes;
  const kind = d.partitioned ? t("ex_hd") : v[0].bytes <= 2949120 ? t("ex_floppy") : t("ex_hd");
  const parts = v.length > 1 ? ` · ${t("ex_parts", { n: v.length })}` : "";
  const labels = v.map((x) => x.label).filter(Boolean);
  $("ex-name").textContent = d.name;
  $("ex-info").textContent = `${kind} · ${[...new Set(v.map((x) => `FAT${x.type}`))].join(" + ")} · ` +
    fmtSize(v.reduce((n, x) => n + x.bytes, 0)) + parts + (labels.length ? ` · ${t("ex_label", { label: labels.join(", ") })}` : "");
  $("ex-stats").textContent = t("ex_stats", { files: files.length, dirs: d.files.length - files.length, size: fmtSize(bytes) });
  const ul = $("ex-files");
  ul.textContent = "";
  for (const f of [...d.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const li = document.createElement("li");
    li.classList.toggle("is-dir", !!f.dir);
    const a = document.createElement("span"), b = document.createElement("span");
    a.textContent = f.dir ? `${f.path}/` : f.path;
    b.textContent = f.dir ? "" : fmtSize(f.data.length);
    li.append(a, b);
    ul.append(li);
  }
  const warn = v.flatMap((x) => x.warnings);
  exStatus(warn.length ? t("ex_warn", { list: warn.join(", ") }) : "", warn.length > 0);
  exDrop.hidden = true;
  $("ex-loaded").hidden = false;
}

$("ex-other").addEventListener("click", () => {
  extracted = null;
  exStatus("");
  $("ex-loaded").hidden = true;
  exDrop.hidden = false;
  exDrop.focus();
});
$("ex-zip").addEventListener("click", () => {
  if (extracted) save(writeZip(extracted.files), `${extracted.name}.zip`);
});
for (const core of ["dosat", "dosxt"]) {
  $(`ex-${core}`).addEventListener("click", () => {
    if (!extracted) return;
    selectCore(core);
    setGame(extracted.files.map((f) => ({ ...f })), extracted.name);
    $("s-game").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

// ------------------------------------------------------------ install from CD
let install = null, installCd = null;
function cdStatus(msg, err) {
  const s = $("cd-status");
  s.hidden = !msg;
  s.textContent = msg || "";
  s.classList.toggle("is-error", !!err);
}
$("pick-cd").addEventListener("click", () => $("in-cd").click());
$("in-cd").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  $("s-game").hidden = true;
  $("s-cdinst").hidden = false;
  cdStatus(t("cd_inst_loading"));
  try {
    const cd = await cdEntries(files);
    installCd = { image: cd.image, files: files.map((f) => ({ name: f.name, file: f })) };
    install = await startInstall($("dos"), cd);
    cdStatus("");
  } catch (err) {
    cdStatus(err.code ? t(err.code, { name: err.message }) : t("cd_inst_fail", { why: String(err.message || err) }), true);
  }
});
async function endInstall(keep) {
  let files = [];
  if (install && keep) {
    cdStatus(t("loading"));
    try { files = await install.read(); } catch (err) { cdStatus(String(err.message || err), true); return; }
    if (!files.some((f) => !f.dir)) { cdStatus(t("cd_inst_empty"), true); return; }
  }
  if (install) await install.stop();
  install = null;
  $("s-cdinst").hidden = true;
  $("s-game").hidden = false;
  cdStatus("");
  if (keep && files.length)
    setGame(files, installCd.image.replace(/\.[^.]*$/, ""), { image: installCd.image }, installCd.files, true);
}
$("cd-done").addEventListener("click", () => endInstall(true));
$("cd-cancel").addEventListener("click", () => endInstall(false));

function resetGame() {
  state.game = null;
  drop.hidden = false;
  $("loaded").hidden = true;
  $("steps").hidden = true;
}

function status(msg, isError = false) {
  const el = $("status");
  el.hidden = !msg;
  el.textContent = msg;
  el.classList.toggle("is-error", isError);
}

// ------------------------------------------------------------ form
function fillPrograms() {
  const sel = $("o-program");
  sel.textContent = "";
  for (const p of state.progs) sel.add(new Option(`${p.path}  ·  ${fmtSize(p.size)}`, p.path));
  $("no-program").hidden = state.progs.length > 0;
}

// If the game already carries an AUTOEXEC.BAT, start what it starts.
function presetFromAutoexec() {
  $("o-args").value = "";
  const f = state.game.root.children.find((c) => !c.dir && c.name.toUpperCase() === "AUTOEXEC.BAT");
  if (!f) return;
  const lines = new TextDecoder("latin1").decode(f.data).split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/^(@|echo\b|rem\b|::|cls\b|[a-z]:$)/i.test(l));
  let dir = "";
  for (const l of lines) {
    const cd = l.match(/^cd\s*\\?(.*)$/i);
    if (cd) { dir = cd[1].replace(/^\\+/, "").toUpperCase(); continue; }
    const [cmd, ...rest] = l.split(/\s+/);
    const base = cmd.toUpperCase().replace(/\.(EXE|COM|BAT)$/, "");
    const hit = state.progs.find((p) => p.base === base && p.dir.toUpperCase() === dir);
    if (hit) { $("o-program").value = hit.path; $("o-args").value = rest.join(" "); }
  }
}

function fillLayouts() {
  const sel = $("o-layout"), keep = sel.value;
  sel.textContent = "";
  sel.add(new Option(t("layout_auto", { what: "…" }), "auto"));
  sel.add(new Option(t("floppy", { kb: "1440" }), "floppy:1440"));
  if (state.core === "dosat") sel.add(new Option(t("floppy", { kb: "2880" }), "floppy:2880"));
  for (const mb of [8, 16, 32, 64, 128]) sel.add(new Option(t("hd", { mb }), `hd:${mb}`));
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "auto";
}

function layoutText(l) {
  return l.kind === "floppy" ? t("floppy", { kb: l.kb === 1440 ? "1440" : "2880" }) : t("hd", { mb: l.mb });
}

const BTN_LABEL = { up: "▲", down: "▼", left: "◀", right: "▶", a: "A", b: "B", game: "GAME", time: "TIME", start: "START", select: "SELECT" };
function renderPad() {
  const C = CORES[state.core], pad = $("pad");
  pad.textContent = "";
  const dl = $("keys");
  dl.textContent = "";
  for (const k of keyNames(state.core)) dl.append(new Option(k));
  // GAME is not offered: it opens the on-screen keyboard in both cores.
  for (const b of C.buttons) {
    if (state.console !== "zelda" && ZELDA_ONLY.includes(b)) continue;
    const wrap = document.createElement("label");
    wrap.className = "key";
    const head = document.createElement("span");
    const chip = document.createElement("span");
    chip.className = "chip" + (b === "a" || b === "b" ? " chip--red" : ["game", "time", "start", "select"].includes(b) ? " chip--gray" : "");
    chip.textContent = BTN_LABEL[b];
    head.append(chip, document.createTextNode(t(`btn_${b}`)));
    const input = document.createElement("input");
    input.setAttribute("list", "keys");
    input.autocomplete = "off"; input.spellcheck = false;
    input.placeholder = t("default_key", { k: C.defaults[b] });
    input.value = state.keys[b] || "";
    input.dataset.btn = b;
    input.addEventListener("input", () => {
      state.keys[b] = input.value;
      const ok = normKey(state.core, input.value).ok;
      input.classList.toggle("bad", !ok);
      input.title = ok ? "" : t("key_bad");
      refresh();
    });
    wrap.append(head, input);
    pad.append(wrap);
  }
}

function opts() {
  return {
    name: $("o-name").value,
    layout: $("o-layout").value,
    program: $("o-program").value,
    args: $("o-args").value,
    pre: $("o-pre").value,
    boot: $("o-boot").value,
    bootType: $("o-boottype").value,
    cycles: $("o-cycles").value,
    sound: $("o-sound").value,
    xms: $("o-xms").checked,
    ems: $("o-ems").checked,
    vgaPages: $("o-vgapages").value,
    vgaHz: $("o-vgahz").value,
    cpu: $("o-cpu").value,
    video: $("o-video").value,
    vram: $("o-vram").value,
    mouse: $("o-mouse").checked,
    cd: state.core === "dosat" ? $("o-cd").value.trim() : "",
    keys: Object.fromEntries(Object.entries(state.keys).filter(([b, v]) =>
      normKey(state.core, v).ok && (state.console === "zelda" || !ZELDA_ONLY.includes(b)))),
  };
}

for (const el of document.querySelectorAll("#s-game input, #s-game select, #steps input, #steps select")) {
  if (el.closest("#pad")) continue;
  el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input", refresh);
}

// ------------------------------------------------------------ DosXT boot disk
// What the user's DosXT boots from is the same for every game: remember it.
const XTBOOT_KEY = "dos-gnw-imager.xtboot";
try {
  const saved = JSON.parse(localStorage.getItem(XTBOOT_KEY) || "null");
  if (saved && ["freedos", "floppy", "hd", "none"].includes(saved.type)) {
    $("o-boottype").value = saved.type;
    if (typeof saved.name === "string" && saved.name) $("o-boot").value = saved.name;
  }
} catch { /* defaults */ }
function saveXtBoot() {
  try { localStorage.setItem(XTBOOT_KEY, JSON.stringify({ type: $("o-boottype").value, name: $("o-boot").value })); } catch { /* not remembered */ }
}
$("o-boottype").addEventListener("change", saveXtBoot);
$("o-boot").addEventListener("change", saveXtBoot);

// ------------------------------------------------------------ preview
function refresh() {
  if (!state.game) return;
  const o = opts();
  try {
    state.prep = prepare(state.core, state.game, o);
  } catch (err) {
    status(t("err_build", { why: err.message }), true);
    return;
  }
  const p = state.prep;
  const autoOpt = $("o-layout").options[0];
  autoOpt.textContent = t("layout_auto", { what: layoutText(p.auto) });
  const det = $("renamed");
  det.hidden = !p.renamed.length;
  if (p.renamed.length) {
    det.querySelector("summary").textContent = t("renamed", { n: p.renamed.length });
    const ul = det.querySelector("ul");
    ul.textContent = "";
    for (const r of p.renamed.slice(0, 500)) {
      const li = document.createElement("li");
      li.textContent = `${r.from}  →  ${r.to}`;
      ul.append(li);
    }
  }
  $("cfg-preview").textContent = p.cfgText;
  if (state.core === "dosxt") {
    const type = $("o-boottype").value;
    $("boot-name").hidden = type === "none" || type === "freedos";
    $("game-drive").textContent = t("game_drive", { d: xtGameDrive(type, p.layout.kind).toUpperCase() });
  }
  const tree = $("sd-tree");
  tree.textContent = "";
  // [prefix, name, kind]: kind "b" = in the download, "m" = yours to add once
  const lines = [["/", ""]];
  if (state.core === "dosxt") {
    // DosXT: the boot disk in /bios/dosxt, like a BIOS (FreeDOS: in the download; your MS-DOS:
    // yours to add); the .cfg in /data/dos/dosxt
    const bootType = $("o-boottype").value;
    const bootLine = bootType === "freedos" ? ["│     └─ ", "!BOOT.img  (FreeDOS)", "b"]
      : bootType === "none" ? null : ["│     └─ ", `${$("o-boot").value || "!BOOT.img"}  (MS-DOS)`, "m"];
    if (bootLine) lines.push(["├─ bios/", ""], ["│  └─ dosxt/", ""], bootLine);
    lines.push(["├─ cores/", ""], ["│  └─ ", "dosxt.bin", "m"],
               ["├─ data/", ""], ["│  └─ dos/", ""], ["│     └─ dosxt/", ""], ["│        └─ ", p.cfgName, "b"]);
  } else {
    // DosAT: the .cfg in /data/dos/dosat
    lines.push(["├─ cores/", ""], ["│  └─ ", "dosat.bin", "m"],
               ["├─ data/", ""], ["│  └─ dos/", ""], ["│     └─ dosat/", ""], ["│        └─ ", p.cfgName, "b"]);
  }
  lines.push(["└─ roms/", ""], ["   └─ dos/", ""]);
  // The CD image goes beside the disk: in the download when it came with the
  // game, yours to copy when its name was typed.
  const cdName = o.cd;
  const cdHere = cdName ? cdFiles(cdName) : [];
  const cdLines = !cdName ? [] : cdHere.length ? cdHere.map((f) => [f.name, "b"]) : [[cdName, "m"]];
  const rom = [[p.imageName, "b"], ...cdLines];
  rom.forEach(([n, k], i) => lines.push([`      ${i === rom.length - 1 ? "└─" : "├─"} `, n, k]));
  for (const [pre, name, kind] of lines) {
    tree.append(document.createTextNode(pre));
    if (name) { const el = document.createElement(kind === "b" ? "b" : "i"); el.textContent = name; tree.append(el); }
    tree.append(document.createTextNode("\n"));
  }
  if (cdName && cdName.length > 63) status(t("cd_long"), true);
  $("dl-image").textContent = `${t("dl_image")}: ${p.imageName}`;
  $("dl-cfg").textContent = p.cfgName;
  if (!$("status").classList.contains("is-error")) status("");
}

// ------------------------------------------------------------ the core
// A plain link to the core's latest release: GitHub's "latest/download" URL
// always serves the newest one. (It cannot go in the .zip: a page cannot
// download a GitHub release asset from another site, and a core in every
// game's .zip would overwrite whatever core the card already has.)
const CORE_REPO = { dosat: "DosAT-retro-go-sd", dosxt: "DosXT-retro-go-sd" };
// what each release carries: DosAT its core; DosXT one .zip with the whole SD layout (the core,
// the FreeDOS boot disk and the empty folders), to unzip at the root of the card
const CORE_FILE = { dosat: "dosat.bin", dosxt: "dosxt-freedos.zip" };
const coreVersion = {};
function showCoreLink(core = state.core) {
  if (!CORE_REPO[core]) return;          // the tools tab: keep the last one
  const a = $("dl-core");
  a.href = `https://github.com/julenvitoria/${CORE_REPO[core]}/releases/latest/download/${CORE_FILE[core]}`;
  a.textContent = coreVersion[core]
    ? t("dl_core_ver", { file: CORE_FILE[core], ver: coreVersion[core] })
    : t("dl_core", { file: CORE_FILE[core] });
}
// The version number is a nicety: GitHub's API answers pages from any site,
// a few dozen times an hour per visitor. Without it the button just has no number.
for (const core of Object.keys(CORE_REPO)) {
  fetch(`https://api.github.com/repos/julenvitoria/${CORE_REPO[core]}/releases/latest`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j?.tag_name) { coreVersion[core] = j.tag_name; showCoreLink(); } })
    .catch(() => { /* no number */ });
}

// ------------------------------------------------------------ download
function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

async function withBuild(fn) {
  if (!state.prep) return;
  const btns = document.querySelectorAll(".dl button");
  btns.forEach((b) => (b.disabled = true));
  status(t("building"));
  await new Promise((r) => setTimeout(r, 30));       // let the message paint
  try {
    const o = opts();
    const out = build(state.prep, o);
    status("");
    await fn(out);
  } catch (err) {
    status(t("err_build", { why: err.message }), true);
  } finally {
    btns.forEach((b) => (b.disabled = false));
  }
}

// The CD files the .cfg names that came with the game: the image itself and,
// for a .cue, everything else that came with it (its .bin).
function cdFiles(name) {
  if (!state.cd.some((f) => f.name.toLowerCase() === name.toLowerCase())) return [];
  return state.cd;
}

// DosXT's FreeDOS boot floppy (freedos/: made by DosXT's tools/fat12.py freedosdisk from the
// FreeDOS 1.3 Floppy Edition), with its notice and licence, into /bios/dosxt of the download.
let freedosCache = null;
async function freedosFiles() {
  if (!freedosCache) {
    freedosCache = Promise.all([["BOOT.img", "!BOOT.img"], ["FREEDOS.TXT", "FREEDOS.TXT"], ["COPYING.txt", "COPYING.txt"]]
      .map(async ([src, name]) => {
        const r = await fetch(`freedos/${src}`);
        if (!r.ok) throw new Error(`freedos/${src}: ${r.status}`);
        return { path: `bios/dosxt/${name}`, data: new Uint8Array(await r.arrayBuffer()) };
      }));
    freedosCache.catch(() => { freedosCache = null; });
  }
  return freedosCache;
}

const cfgBytes = (text) => new TextEncoder().encode(text.replace(/\r?\n/g, "\r\n"));
$("dl-zip").addEventListener("click", () => withBuild(async ({ image, cfgText }) => {
  const p = state.prep;
  const files = [{ path: p.paths.image, data: image.bytes }, { path: p.paths.cfg, data: cfgBytes(cfgText) }];
  const dir = p.paths.image.slice(0, p.paths.image.lastIndexOf("/") + 1);
  for (const f of state.core === "dosat" ? cdFiles(opts().cd) : [])
    files.push({ path: dir + f.name, data: f.data || new Uint8Array(await f.file.arrayBuffer()) });
  if (state.core === "dosxt" && opts().bootType === "freedos") files.push(...await freedosFiles());
  save(writeZip(files), `${p.name}-${state.core}.zip`);
}));
$("dl-image").addEventListener("click", () => withBuild(({ image }) => save(new Blob([image.bytes]), state.prep.imageName)));
$("dl-cfg").addEventListener("click", () => {
  if (!state.prep) return;
  save(new Blob([cfgBytes(state.prep.cfgText)], { type: "text/plain" }), state.prep.cfgName);
});

// ------------------------------------------------------------ start
selectCore("dosat");
useLang(initialLang());
