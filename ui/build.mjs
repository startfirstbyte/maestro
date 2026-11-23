import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'app.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  write: false,
  define: { __MAESTRO_VERSION__: JSON.stringify(pkg.version) },
});

const js = result.outputFiles[0].text;
const safeJs = js.replace(/<\/script/gi, '<\\/script');
const template = fs.readFileSync(path.join(__dirname, 'src', 'index.html'), 'utf8');
const html = template.replace('<!-- APP_SCRIPT -->', () => `<script>${safeJs}</script>`);
fs.writeFileSync(path.join(outDir, 'app.html'), html, 'utf8');
console.log(`Built ${path.join(outDir, 'app.html')} (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KiB)`);
