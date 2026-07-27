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
 *  - 목록용 썸네일: theme이 아닌 팩은 preview/ 폴더에 최장변 128px webp 썸네일을 만든다.
 *    pack.json에 preview가 이미 있으면 그 목록을 존중(대표 스티커 수동 지정),
 *    없으면 에셋 파일명 오름차순 앞 9개로 자동 생성 — 순서는 파일명 정렬로 결정적이다.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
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

const IMAGE_ASSET = /\.(png|jpe?g|webp)$/i;
const MAX_PREVIEW = 9;
// 256인 이유: 카드 4~5열 × 크기변동 1.2배 × HiDPI(dpr 2) = 180~230px 필요.
// 그리고 원본 512의 정확히 1/2이라 픽셀 격자가 깨지지 않는다.
const PREVIEW_MAX_EDGE = 256;

/**
 * 256px 썸네일 생성 — 알파 유지, 256px 이하면 리사이즈 없음(withoutEnlargement).
 * pixelArt(스티커·키링): nearest 커널 + lossless — lanczos3 축소는 하드 엣지를 뭉갠다.
 * 그 외(사진성 이미지): 기본 커널(lanczos3) + lossless/q85 중 작은 쪽.
 */
export async function encodeThumb(input, { pixelArt }) {
  const base = sharp(input).resize({
    width: PREVIEW_MAX_EDGE,
    height: PREVIEW_MAX_EDGE,
    fit: 'inside',
    withoutEnlargement: true,
    // fastShrinkOnLoad를 끄지 않으면 webp/jpeg 입력은 디코드 단계에서 libwebp 스케일러로
    // 축소돼 kernel 옵션이 아예 무시된다 (nearest == lanczos 바이트 동일로 실측 확인)
    ...(pixelArt ? { kernel: 'nearest', fastShrinkOnLoad: false } : {}),
  });
  let chosen = await base.clone().webp({ lossless: true }).toBuffer();
  if (!pixelArt) {
    // 자동 화질 강등은 두지 않는다 — 조용한 강등은 원인 모를 화질 저하로 돌아온다.
    // 상한 초과는 validate가 에러로 잡고, 운영자가 원본을 보고 판단한다.
    const lossy = await base.clone().webp({ quality: 85 }).toBuffer();
    if (lossy.length < chosen.length) chosen = lossy;
  }
  return chosen;
}

async function makeThumb(srcFile, outFile, { pixelArt }) {
  const chosen = await encodeThumb(readFileSync(srcFile), { pixelArt });
  // 내용이 같으면 다시 쓰지 않는다 — 재실행 시 git이 더러워지지 않게
  if (existsSync(outFile) && readFileSync(outFile).equals(chosen)) return false;
  writeFileSync(outFile, chosen);
  console.log(`  ${path.relative(ROOT, outFile)} 생성 (${(chosen.length / 1024).toFixed(1)}KB)`);
  return true;
}

/**
 * 목록용 썸네일 생성 + pack.preview 갱신.
 * preview 항목과 원본 에셋은 확장자 제외 파일명(basename)으로 대응한다.
 */
async function generatePreviews(packPath, pack, pixelArt) {
  const hasManualList = Array.isArray(pack.preview) && pack.preview.length > 0;
  const imageAssets = pack.assets.filter((a) => IMAGE_ASSET.test(a));
  // 파일명 오름차순 — 파일 시스템 순회 순서에 의존하지 않는 결정적 정렬 (코드포인트 비교)
  const sorted = [...imageAssets].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const list = hasManualList
    ? pack.preview.slice(0, MAX_PREVIEW).map(renameRef)
    : sorted.slice(0, MAX_PREVIEW).map((a) => `preview/${path.basename(a)}`);
  if (list.length === 0) return false;

  const stem = (p) => path.basename(p).replace(/\.[^.]+$/, '');
  const assetByStem = new Map(imageAssets.map((a) => [stem(a), a]));

  mkdirSync(path.join(packPath, 'preview'), { recursive: true });
  let changed = false;
  for (const ref of list) {
    const src = assetByStem.get(stem(ref));
    if (!src) {
      console.warn(`  경고: ${ref}에 대응하는 원본 에셋이 없어 건너뜀`);
      continue;
    }
    if (await makeThumb(path.join(packPath, src), path.join(packPath, ref), { pixelArt })) changed = true;
  }

  if (JSON.stringify(pack.preview ?? null) !== JSON.stringify(list)) {
    pack.preview = list;
    changed = true;
  }
  return changed;
}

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

  // 목록용 썸네일 — theme 팩은 preview 대신 인덱스 생성 시 swatch(대표 색상)를 쓴다
  if (pack.type !== 'theme') {
    if (await generatePreviews(packPath, pack, forceLossless)) changed = true;
  }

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

// CLI 실행 (테스트에서 encodeThumb만 import할 수 있게 가드)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`normalize: ${path.relative(ROOT, target) || '.'}`);
  await walk(target);
  console.log('done — 검증(npm run validate)을 다시 실행하세요');
}
