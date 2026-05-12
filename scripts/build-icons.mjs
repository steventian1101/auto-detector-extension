import sharp from 'sharp';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const svgPath = resolve(root, 'assets', 'icon.svg');
const outDir = resolve(root, 'public', 'icons');
const sizes = [16, 32, 48, 128];

mkdirSync(outDir, { recursive: true });
const svg = readFileSync(svgPath);

await Promise.all(
  sizes.map(async (size) => {
    const out = resolve(outDir, `icon${size}.png`);
    await sharp(svg, { density: 384 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(out);
    console.log(`✓ ${out}`);
  })
);
