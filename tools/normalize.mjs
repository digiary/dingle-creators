/**
 * 커밋 전 에셋 정규화 — png/jpg를 webp로 변환하고 pack.json/author.json을 갱신한다.
 *
 *   node tools/normalize.mjs [packs 하위 경로]
 *   예) node tools/normalize.mjs                  # packs/ 전체
 *       node tools/normalize.mjs packs/haepi-bear # 작가 폴더 하나만
 *
 * 정책:
 *  - sticker/keyring: 무조건 lossless webp — 픽셀아트 하드 엣지 보존.
 *    앱 설치 시 재인코딩이 있으므로 여기서 lossy를 쓰면 손실이 중첩된다.
 *  - 그 외(배경/헤더/커버/아바타/테마 프리뷰): lossless와 q85를 모두 인코딩해 작은 쪽 채택.
 *  - gif(애니메이션)·기존 webp·json은 건드리지 않는다.
 *  - 변환 후 원본 png/jpg는 삭제 — git 히스토리에 큰 원본이 박히지 않게 커밋 전에 실행할 것.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const args = process.argv.slice(2);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.resolve(ROOT, args[0] ?? 'packs');

const CONVERTIBLE = new Set(['.png', '.jpg', '.jpeg']);

async function toWebp(file, { forceLossless }) {
  const input = readFileSync(file);
  const lossless = await sharp(input).webp({ lossless: true }).toBuffer();
  let chosen = lossless;
  let mode = 'lossless';
  if (!forceLossless) {
    const lossy = await sharp(input).webp({ quality: 85 }).toBuffer();
    if (lossy.length < lossless.length) {
      chosen = lossy;
      mode = 'q85';
    }
  }
  const outFile = file.replace(/\.(png|jpe?g)$/i, '.webp');
  writeFileSync(outFile, chosen);
  unlinkSync(file);
  const saved = ((1 - chosen.length / input.length) * 100).toFixed(0);
  console.log(`  ${path.relative(ROOT, file)} -> ${path.basename(outFile)} [${mode}] ${(input.length / 1024).toFixed(0)}KB -> ${(chosen.length / 1024).toFixed(0)}KB (${saved}% 절감)`);
  return path.basename(outFile);
}

const renameRef = (ref) => ref.replace(/\.(png|jpe?g)$/i, '.webp');

async function normalizePack(packPath, packJsonFile) {
  const pack = JSON.parse(readFileSync(packJsonFile, 'utf8'));
  const forceLossless = pack.type === 'sticker' || pack.type === 'keyring';
  let changed = false;

  // cover — 커버는 미리보기용이므로 작은 쪽 채택
  const coverFile = path.join(packPath, pack.cover);
  if (existsSync(coverFile) && CONVERTIBLE.has(path.extname(coverFile).toLowerCase())) {
    await toWebp(coverFile, { forceLossless: false });
    pack.cover = renameRef(pack.cover);
    changed = true;
  }

  const newAssets = [];
  for (const asset of pack.assets) {
    const assetFile = path.join(packPath, asset);
    if (existsSync(assetFile) && CONVERTIBLE.has(path.extname(assetFile).toLowerCase())) {
      await toWebp(assetFile, { forceLossless });
      newAssets.push(renameRef(asset));
      changed = true;
    } else {
      newAssets.push(asset);
    }
  }
  pack.assets = newAssets;

  if (changed) writeFileSync(packJsonFile, JSON.stringify(pack, null, 2) + '\n');
}

async function normalizeAuthor(authorPath, authorJsonFile) {
  const author = JSON.parse(readFileSync(authorJsonFile, 'utf8'));
  const avatarFile = path.join(authorPath, author.avatar);
  if (existsSync(avatarFile) && CONVERTIBLE.has(path.extname(avatarFile).toLowerCase())) {
    await toWebp(avatarFile, { forceLossless: false });
    author.avatar = renameRef(author.avatar);
    writeFileSync(authorJsonFile, JSON.stringify(author, null, 2) + '\n');
  }
}

async function walk(dir) {
  const authorJson = path.join(dir, 'author.json');
  if (existsSync(authorJson)) await normalizeAuthor(dir, authorJson);
  const packJson = path.join(dir, 'pack.json');
  if (existsSync(packJson)) {
    await normalizePack(dir, packJson);
    return; // 팩 폴더 아래로는 내려가지 않음 (assets는 pack.json 기준으로 처리됨)
  }
  for (const entry of readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (statSync(p).isDirectory() && entry !== 'node_modules' && entry !== '.git') await walk(p);
  }
}

console.log(`normalize: ${path.relative(ROOT, target) || '.'}`);
await walk(target);
console.log('done — 검증(npm run validate)을 다시 실행하세요');
