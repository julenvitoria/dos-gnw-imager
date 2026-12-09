# DOS G&W Imager

*[Leer en español](README.es.md)*

In-browser disk image and `.cfg` maker for the DosAT and DosXT Game & Watch cores, which
also gets the files back out of a disk image.

**Open it: <https://julenvitoria.github.io/dos-gnw-imager/>**

1. Pick the core: **DosAT** (386, VGA, Sound Blaster) or **DosXT** (PC XT, CGA).
2. Drop the game's folder or `.zip`.
3. Check the program that starts the game, the options and the buttons
   (Mario or Zelda console).
4. Download the `.zip` and unzip it at the root of the SD card: the disk image
   lands in `/roms/dos/` and the `.cfg` in `/data/dos/dosat/` or `/data/dos/dosxt/`
   (DosXT's boot disk goes in `/bios/dosxt/`; with the FreeDOS option, which is
   free software, the download already brings it).
   The core is a separate button that downloads its latest release, once:
   `dosat.bin` goes in `/cores/`; DosXT's is `dosxt-freedos.zip`, which brings
   the core, FreeDOS and the folders, to unzip at the root of the SD card.
5. Try the game on the console. The `.cfg` is a starting point: every game is
   different, so the final adjustments (CPU speed, buttons…) are yours to make,
   by editing the `.cfg` with any text editor.

Everything happens in your browser: the game's files are not uploaded anywhere.

The **Extract** tab does the opposite: drop a disk image (`.dsk`, `.img`, `.ima`…) and
get a `.zip` with its files and folders, or take them straight to the DosAT or DosXT tab
to make a new disk (to change the `.cfg`, or move a game to the other core). It reads
FAT12, FAT16 and FAT32 floppies and hard disks, with partitions and long file names, like
the ones this page, DOSBox or WinImage make.

The **Guides** tab links to the cores' guides and to the [G&W Catalog](https://julenvitoria.github.io/gnw-catalog/)
(more cores, homebrews and tools for the console, CoverStudio among them).

Languages: English, Spanish, French, German, Italian, Portuguese (Portugal and
Brazil), Russian, Chinese (Simplified and Traditional), Japanese and Korean. The page follows the browser's language and remembers a choice made
with the selector. A language is one file in `js/lang/` (missing texts fall
back to English) plus one line in `js/i18n.js`.

## The disks it makes

The same layouts as the cores' own tools
([`make_dsk.py`](https://github.com/julenvitoria/DosAT-retro-go-sd/blob/main/scripts/make_dsk.py) and
[`fat12.py`](https://github.com/julenvitoria/DosXT-retro-go-sd/blob/main/tools/fat12.py)):

- **Floppy** (1.44 MB, or 2.88 MB in DosAT) when the game fits.
- **Hard disk** otherwise: one FAT12/FAT16 partition, sized at 1.25× the game
  plus 1 MB, so the game has room for its saves.
- Long file names become DOS 8.3 names (`Fichero largo.dat` → `FICHER~1.DAT`);
  the page lists every name it changed.
- **DosAT, CD games**: if the folder or `.zip` carries the CD image (`.iso`,
  or `.cue` + `.bin`), it is not put in the disk: it goes in the download
  beside it and the `.cfg` mounts it as drive D: (`[cd] image`). Its name can
  also be typed in "CD disc" and the image copied to `/roms/dos/` by hand.
- **DosAT, install from CD**: the "Install from CD" button opens a DOSBox
  ([js-dos](https://js-dos.com), GPL-2.0, downloaded only when used) with the
  CD image as D: and an empty C:. Run the game's installer, press "Done" and
  whatever is in C: becomes the disk, with the CD image beside it as D:. The
  whole image is loaded into the browser's memory.
- **DosAT**: the game's files are the root of the disk, and an `AUTOEXEC.BAT`
  starts it, so the `.dsk` also works without its `.cfg`.
- **DosXT**: a hard-disk game goes in its own folder. You choose what your
  DosXT boots from (a DOS floppy, a hard disk with DOS, or nothing) and the
  page works out the game's drive: B:/C: with a boot floppy, A:/D: with a
  boot hard disk, A:/C: with none. The choice is remembered.

## Development

The logos (`img/logo-*.svg`) are made by `python3 tools/make_logos.py`.

No build step: plain HTML, CSS and JavaScript modules, served as they are by
GitHub Pages. To try it locally, serve the folder (modules do not load from
`file://`):

```
python3 -m http.server 8000
```

Tests (need Node and mtools):

```
test/run-tests.sh                 # disk images: round-trip through mtools + FAT check, and reading them back (Extract)
node test/browser.mjs             # the page in Chromium (needs Playwright and a server on :8765)
```
