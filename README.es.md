# DOS G&W Imager

*[Read in English](README.md)*

Creador de imágenes de disco y `.cfg` en el navegador para los cores DosAT y DosXT de Game & Watch,
que también saca los archivos de una imagen de disco.

**Ábrelo: <https://julenvitoria.github.io/dos-gnw-imager/>**

1. Elige el core: **DosAT** (386, VGA, Sound Blaster) o **DosXT** (PC XT, CGA).
2. Arrastra la carpeta o el `.zip` del juego.
3. Revisa el programa que arranca el juego, las opciones y los botones
   (consola de Mario o de Zelda).
4. Descarga el `.zip` y descomprímelo en la raíz de la tarjeta SD: la imagen
   queda en `/roms/dos/` y el `.cfg` en `/data/dos/dosat/` o `/data/dos/dosxt/`
   (el disco de arranque de DosXT va en `/bios/dosxt/`; con la opción FreeDOS,
   que es libre, la descarga ya lo trae).
   El core es un botón aparte que descarga su última release, una sola vez:
   `dosat.bin` va en `/cores/`; el de DosXT es `dosxt-freedos.zip`, que trae
   el core, FreeDOS y las carpetas, y se descomprime en la raíz de la SD.
5. Prueba el juego en la consola. El `.cfg` es un punto de partida: cada juego
   es distinto, así que el ajuste final (velocidad de CPU, botones…) lo haces
   tú, editando el `.cfg` con cualquier editor de texto.

Todo ocurre en tu navegador: los archivos del juego no se suben a ningún sitio.

La pestaña **Extraer** hace lo contrario: arrastra una imagen de disco (`.dsk`, `.img`,
`.ima`…) y te devuelve un `.zip` con sus archivos y carpetas, o llévalos directamente a la
pestaña DosAT o DosXT para crear un disco nuevo (para cambiar el `.cfg` o pasar un juego al
otro core). Lee disquetes y discos duros FAT12, FAT16 y FAT32, con particiones y nombres
largos, como los que crean esta página, DOSBox o WinImage.

La pestaña **Guías** enlaza a las guías de los cores y al [G&W Catalog](https://julenvitoria.github.io/gnw-catalog/)
(más cores, homebrews y herramientas para la consola, CoverStudio entre ellas).

Idiomas: inglés, español, francés, alemán, italiano, portugués (Portugal y
Brasil), ruso,
chino (simplificado y tradicional), japonés y coreano. La página sigue el idioma del navegador y recuerda el que elijas en
el selector. Cada idioma es un archivo en `js/lang/` (lo que falte sale en
inglés) y una línea en `js/i18n.js`.

## Los discos que crea

Los mismos formatos que las herramientas de los cores
([`make_dsk.py`](https://github.com/julenvitoria/DosAT-retro-go-sd/blob/main/scripts/make_dsk.py) y
[`fat12.py`](https://github.com/julenvitoria/DosXT-retro-go-sd/blob/main/tools/fat12.py)):

- **Disquete** (1,44 MB, o 2,88 MB en DosAT) si el juego cabe.
- **Disco duro** si no: una partición FAT12/FAT16 de 1,25 veces el juego más
  1 MB, para que el juego tenga sitio para sus partidas.
- Los nombres largos pasan a formato DOS 8.3 (`Fichero largo.dat` →
  `FICHER~1.DAT`); la página muestra todos los que ha cambiado.
- **DosAT, juegos en CD**: si la carpeta o el `.zip` trae la imagen del CD
  (`.iso`, o `.cue` + `.bin`), no se mete en el disco: va en la descarga junto
  a él y el `.cfg` la monta como unidad D: (`[cd] image`). También se puede
  escribir su nombre en «Disco de CD» y copiarla a mano a `/roms/dos/`.
- **DosAT, instalar desde CD**: el botón «Instalar desde CD» abre un DOSBox
  ([js-dos](https://js-dos.com), GPL-2.0, que se descarga solo al usarlo) con
  la imagen del CD como D: y C: vacía. Ejecutas el instalador del juego, pulsas
  «Terminado» y lo que haya en C: se convierte en el disco, con la imagen del
  CD a su lado como D:. La imagen entera se carga en la memoria del navegador.
- **DosAT**: los archivos del juego van en la raíz del disco y un
  `AUTOEXEC.BAT` lo arranca, así que el `.dsk` funciona también sin su `.cfg`.
- **DosXT**: un juego en disco duro va en su propia carpeta. Eliges desde
  dónde arranca tu DosXT (un disquete de DOS, un disco duro con DOS o nada) y
  la página calcula la unidad del juego: B:/C: con disquete de arranque, A:/D:
  con disco duro de arranque y A:/C: sin ninguno. La elección se recuerda.

## Desarrollo

Los iconos (`img/logo-*.svg`) se generan con `python3 tools/make_logos.py`.

Sin compilación: HTML, CSS y módulos de JavaScript tal cual, que GitHub Pages
sirve directamente. Para probarlo en local, sirve la carpeta (los módulos no
cargan desde `file://`):

```
python3 -m http.server 8000
```

Pruebas (necesitan Node y mtools):

```
test/run-tests.sh                 # imágenes: ida y vuelta con mtools + comprobación de la FAT, y su lectura (Extraer)
node test/browser.mjs             # la página en Chromium (Playwright y un servidor en :8765)
```
