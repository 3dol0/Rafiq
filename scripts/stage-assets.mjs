import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const path = (name) => fileURLToPath(new URL(name, root));
const pdf = 'node_modules/pdfjs-dist/';
const fonts = 'node_modules/@fontsource/ibm-plex-sans-arabic/files/';
await mkdir(path('dist/'), { recursive: true });
await cp(path('public/'), path('dist/'), { recursive: true });
await Promise.all([
  ...['pdf.mjs', 'pdf.worker.mjs'].map((file) => cp(path(pdf + 'build/' + file), path('dist/' + file))),
  ...['standard_fonts', 'cmaps', 'wasm', 'iccs'].map((directory) =>
    cp(path(pdf + directory), path('dist/pdf-assets/' + directory), { recursive: true }),
  ),
  ...[400, 500, 600, 700].map((weight) => {
    const file = 'ibm-plex-sans-arabic-arabic-' + weight + '-normal.woff2';
    return cp(path(fonts + file), path('dist/fonts/' + file));
  }),
  cp(path(pdf + 'LICENSE'), path('dist/licenses/pdfjs.txt')),
  cp(path('node_modules/@fontsource/ibm-plex-sans-arabic/LICENSE'), path('dist/licenses/plex.txt')),
]);
