/**
 * 샘플 팩 자산(PNG) 생성 — 개발용 1회성 스크립트.
 * 재실행 시 png가 다시 생기므로 tools/normalize.mjs를 이어서 돌릴 것.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (...p) => {
  const file = path.join(root, ...p);
  mkdirSync(path.dirname(file), { recursive: true });
  return file;
};

const png = (svg, file) => sharp(Buffer.from(svg)).png().toFile(file);

const bearFace = (fill, cheek) => `
  <g>
    <circle cx="120" cy="120" r="58" fill="${fill}"/>
    <circle cx="76" cy="76" r="24" fill="${fill}"/>
    <circle cx="164" cy="76" r="24" fill="${fill}"/>
    <circle cx="76" cy="76" r="12" fill="${cheek}"/>
    <circle cx="164" cy="76" r="12" fill="${cheek}"/>
    <circle cx="100" cy="112" r="7" fill="#3b2f27"/>
    <circle cx="140" cy="112" r="7" fill="#3b2f27"/>
    <ellipse cx="120" cy="136" rx="16" ry="12" fill="#f7ede2"/>
    <circle cx="120" cy="132" r="6" fill="#3b2f27"/>
    <circle cx="88" cy="136" r="10" fill="${cheek}" opacity="0.7"/>
    <circle cx="152" cy="136" r="10" fill="${cheek}" opacity="0.7"/>
  </g>`;

const jobs = [];

// ── haepi-bear 작가 ──
jobs.push(png(
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 240 240">
    <rect width="240" height="240" fill="#f4e3cf"/>${bearFace('#c89b6f', '#e8b4a0')}
  </svg>`,
  out('packs', 'haepi-bear', 'avatar.png'),
));

// bear-daily 스티커 4종 (512×512 투명 PNG)
const stickerColors = [
  ['#c89b6f', '#e8b4a0'],
  ['#a67c52', '#d99a86'],
  ['#e0b98a', '#f0c9b0'],
  ['#8f6b48', '#c98d78'],
];
stickerColors.forEach(([fill, cheek], i) => {
  jobs.push(png(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 240 240">${bearFace(fill, cheek)}</svg>`,
    out('packs', 'haepi-bear', 'bear-daily', 'assets', `0${i + 1}.png`),
  ));
});

jobs.push(png(
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
    <rect width="800" height="600" fill="#fdf3e7"/>
    <g transform="translate(160,110) scale(1.6)">${bearFace('#c89b6f', '#e8b4a0')}</g>
    <text x="400" y="520" font-family="sans-serif" font-size="44" fill="#6b5645" text-anchor="middle">bear-daily</text>
  </svg>`,
  out('packs', 'haepi-bear', 'bear-daily', 'cover.png'),
));

// milk-latte 테마 — 커버·프리뷰는 팔레트 스와치로 구성
const latte = ['#f5ede3', '#e6d3c1', '#d9c0a8', '#c4a98f', '#b08d6a', '#5d4a38'];
const swatches = (w, h) => `
  <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 800 600">
    <rect width="800" height="600" fill="#fdf8f1"/>
    ${latte.map((c, i) => `<rect x="${60 + i * 115}" y="180" width="100" height="240" rx="18" fill="${c}" stroke="#c4a98f" stroke-width="2"/>`).join('')}
    <text x="400" y="120" font-family="sans-serif" font-size="44" fill="#5d4a38" text-anchor="middle">milk latte</text>
    <text x="400" y="500" font-family="sans-serif" font-size="26" fill="#97744f" text-anchor="middle">dingle theme sample</text>
  </svg>`;
jobs.push(png(swatches(800, 600), out('packs', 'haepi-bear', 'milk-latte', 'cover.png')));
jobs.push(png(swatches(800, 600), out('packs', 'haepi-bear', 'milk-latte', 'assets', 'preview.png')));

// ── mono-paper 작가 ──
jobs.push(png(
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 240 240">
    <rect width="240" height="240" fill="#eef1f4"/>
    <rect x="50" y="40" width="140" height="160" rx="8" fill="#ffffff" stroke="#8c98a4" stroke-width="4"/>
    <line x1="70" y1="84" x2="170" y2="84" stroke="#b8c2cc" stroke-width="4"/>
    <line x1="70" y1="116" x2="170" y2="116" stroke="#b8c2cc" stroke-width="4"/>
    <line x1="70" y1="148" x2="150" y2="148" stroke="#b8c2cc" stroke-width="4"/>
  </svg>`,
  out('packs', 'mono-paper', 'avatar.png'),
));

const gridBg = (gap, stroke) => `
  <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600" viewBox="0 0 1200 1600">
    <rect width="1200" height="1600" fill="#fcfcfa"/>
    <path d="${Array.from({ length: Math.floor(1200 / gap) }, (_, i) => `M ${(i + 1) * gap} 0 V 1600`).join(' ')}
             ${Array.from({ length: Math.floor(1600 / gap) }, (_, i) => `M 0 ${(i + 1) * gap} H 1200`).join(' ')}"
          stroke="${stroke}" stroke-width="1"/>
  </svg>`;
const dotBg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600" viewBox="0 0 1200 1600">
    <rect width="1200" height="1600" fill="#fcfcfa"/>
    ${Array.from({ length: 32 }, (_, y) =>
      Array.from({ length: 24 }, (_, x) => `<circle cx="${x * 50 + 25}" cy="${y * 50 + 25}" r="2" fill="#c3cbd3"/>`).join('')
    ).join('')}
  </svg>`;
jobs.push(png(gridBg(40, '#dfe5ea'), out('packs', 'mono-paper', 'grid-note', 'assets', '01.png')));
jobs.push(png(dotBg, out('packs', 'mono-paper', 'grid-note', 'assets', '02.png')));
jobs.push(png(
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
    <rect width="800" height="600" fill="#fcfcfa"/>
    <path d="${Array.from({ length: 20 }, (_, i) => `M ${(i + 1) * 40} 0 V 600`).join(' ')}
             ${Array.from({ length: 15 }, (_, i) => `M 0 ${(i + 1) * 40} H 800`).join(' ')}" stroke="#dfe5ea" stroke-width="1"/>
    <text x="400" y="310" font-family="sans-serif" font-size="44" fill="#5d6a76" text-anchor="middle">grid note</text>
  </svg>`,
  out('packs', 'mono-paper', 'grid-note', 'cover.png'),
));

await Promise.all(jobs);
console.log(`done: ${jobs.length} images`);
