/** 스키마·화이트리스트 부정 케이스 테스트 — 잘못된 입력이 실제로 거부되는지 확인 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import sharp from 'sharp';
import { isAllowedLink } from './validate.mjs';
import { encodeThumb } from './normalize.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateAuthor = ajv.compile(readJson('schema/author.schema.json'));
const validatePack = ajv.compile(readJson('schema/pack.schema.json'));
const validateTheme = ajv.compile(readJson('schema/theme.schema.json'));

const goodAuthor = readJson('packs/haepi-bear/author.json');
const goodSticker = readJson('packs/haepi-bear/bear-daily/pack.json');
const goodThemePack = readJson('packs/haepi-bear/milk-latte/pack.json');
const goodTheme = readJson('packs/haepi-bear/milk-latte/assets/theme.json');

let failed = 0;
const expect = (name, actual, expected) => {
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
};

// 유효 샘플은 통과
expect('유효 author 통과', validateAuthor(goodAuthor), true);
expect('유효 sticker pack 통과', validatePack(goodSticker), true);
expect('유효 theme pack 통과', validatePack(goodThemePack), true);
expect('유효 theme.json 통과', validateTheme(goodTheme), true);

// author 부정 케이스
expect('대문자·언더스코어 슬러그 거부', validateAuthor({ ...goodAuthor, id: 'Nana_Gom' }), false);
expect('미지원 링크 타입 거부', validateAuthor({ ...goodAuthor, links: [{ type: 'youtube', url: 'https://youtube.com/@a' }] }), false);
expect('http 링크 거부', validateAuthor({ ...goodAuthor, links: [{ type: 'x', url: 'http://x.com/a' }] }), false);
expect('알 수 없는 최상위 키 거부', validateAuthor({ ...goodAuthor, followers: 100 }), false);
expect('formerIds 허용', validateAuthor({ ...goodAuthor, formerIds: ['old-slug'] }), true);
expect('formerIds 형식 오류 거부', validateAuthor({ ...goodAuthor, formerIds: ['Old_Slug'] }), false);
expect('pack formerIds 허용', validatePack({ ...goodSticker, formerIds: ['bear-day'] }), true);

// pack 부정 케이스
expect('미지원 라이선스 거부', validatePack({ ...goodSticker, license: 'paid' }), false);
expect('미지원 타입 거부', validatePack({ ...goodSticker, type: 'font' }), false);
expect('svg 에셋 거부', validatePack({ ...goodSticker, assets: ['assets/01.svg'] }), false);
expect('gif 에셋 거부 (v1 미지원)', validatePack({ ...goodSticker, assets: ['assets/01.gif'] }), false);
expect('sticker 팩의 json 에셋 거부', validatePack({ ...goodSticker, assets: ['assets/01.png', 'assets/x.json'] }), false);
expect('theme 팩의 json 2개 거부', validatePack({ ...goodThemePack, assets: ['assets/a.json', 'assets/b.json', 'assets/p.png'] }), false);
expect('theme 팩의 json 0개 거부', validatePack({ ...goodThemePack, assets: ['assets/p.png', 'assets/q.png'] }), false);
expect('경로 탈출 에셋 거부', validatePack({ ...goodSticker, assets: ['../evil.png'] }), false);
expect('original 누락 거부', validatePack((({ original, ...rest }) => rest)(goodSticker)), false);
expect('original false 거부', validatePack({ ...goodSticker, original: false }), false);
expect('cover.webp 허용', validatePack({ ...goodSticker, cover: 'cover.webp' }), true);
expect('cover.jpg 거부', validatePack({ ...goodSticker, cover: 'cover.jpg' }), false);
expect('임의 커버 파일명 거부', validatePack({ ...goodSticker, cover: 'mycover.png' }), false);

// preview / swatch 부정 케이스
expect('preview 허용 (이미지 팩)', validatePack({ ...goodSticker, preview: ['preview/01.webp'] }), true);
expect('preview 10개 거부', validatePack({ ...goodSticker, preview: Array.from({ length: 10 }, (_, i) => `preview/${i}.webp`) }), false);
expect('preview 중복 거부', validatePack({ ...goodSticker, preview: ['preview/01.webp', 'preview/01.webp'] }), false);
expect('preview 경로 탈출 거부', validatePack({ ...goodSticker, preview: ['preview/../evil.webp'] }), false);
expect('preview 밖 경로 거부', validatePack({ ...goodSticker, preview: ['assets/01.webp'] }), false);
expect('preview png 거부 (썸네일은 webp만)', validatePack({ ...goodSticker, preview: ['preview/01.png'] }), false);
expect('theme 팩에 preview 거부', validatePack({ ...goodThemePack, preview: ['preview/01.webp'] }), false);
expect('이미지 팩에 swatch 거부', validatePack({ ...goodSticker, swatch: ['#FAEEDA', '#EF9F27', '#854F0B', '#412402'] }), false);
expect('theme 팩 swatch 허용 (수동 오버라이드)', validatePack({ ...goodThemePack, swatch: ['#FAEEDA', '#EF9F27', '#854F0B', '#412402'] }), true);
expect('swatch 3개 거부', validatePack({ ...goodThemePack, swatch: ['#FAEEDA', '#EF9F27', '#854F0B'] }), false);
expect('swatch hex 아닌 값 거부', validatePack({ ...goodThemePack, swatch: ['#FAEEDA', '#EF9F27', '#854F0B', 'red'] }), false);

// theme.json 부정 케이스
expect('팔레트 외 키 거부', validateTheme({ ...goodTheme, uiPalette: { ...goodTheme.uiPalette, hack: '#ffffff' } }), false);
expect('hex 아닌 값 거부', validateTheme({ ...goodTheme, uiPalette: { ...goodTheme.uiPalette, strokeColor: 'url(javascript:x)' } }), false);
expect('필수 팔레트 키 누락 거부', validateTheme({ ...goodTheme, uiPalette: (({ strokeColor, ...rest }) => rest)(goodTheme.uiPalette) }), false);
expect('formatVersion 1 거부', validateTheme({ ...goodTheme, formatVersion: 1 }), false);

// 링크 도메인 화이트리스트 (코드 강제)
expect('x.com 허용', isAllowedLink('x', 'https://x.com/someone'), true);
expect('twitter.com 허용', isAllowedLink('x', 'https://twitter.com/someone'), true);
expect('x 타입에 다른 도메인 거부', isAllowedLink('x', 'https://evil.com/someone'), false);
expect('instagram 서브도메인 위장 거부', isAllowedLink('instagram', 'https://instagram.com.evil.com/a'), false);
expect('postype 서브도메인 허용', isAllowedLink('postype', 'https://nanagom.postype.com'), true);
expect('grafolio.ogq.me 허용', isAllowedLink('grafolio', 'https://grafolio.ogq.me/profile/x'), true);
expect('구 grafolio.naver.com 거부', isAllowedLink('grafolio', 'https://grafolio.naver.com/x'), false);
expect('homepage https 허용', isAllowedLink('homepage', 'https://mysite.example'), true);
expect('homepage http 거부', isAllowedLink('homepage', 'http://mysite.example'), false);
expect('homepage javascript 스킴 거부', isAllowedLink('homepage', 'javascript:alert(1)'), false);

// ── nearest 커널 회귀 테스트 ──
// 픽셀아트 썸네일은 보간 색이 0개여야 한다(결과 색 ⊆ 원본 색 — nearest의 정의).
// sharp 버전이 올라가 fastShrinkOnLoad 기본값이나 커널 동작이 바뀌면 여기서 잡힌다.
// 입력을 일부러 webp로 만든다 — png는 shrink-on-load를 타지 않아 함정이 재현되지 않는다.
{
  const SIZE = 512;
  // 홀수 블록 — 2x2 축소 격자와 어긋나게 해서, 평균 기반 축소라면 경계에서 반드시
  // 혼합 색이 생기게 한다 (격자 정렬된 블록은 평균해도 같은 색이 나와 판별이 안 됨)
  const BLOCK = 5;
  const palette = [
    [255, 0, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 0, 255],
    [0, 0, 0, 0],
  ];
  const px = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const bx = Math.floor(x / BLOCK);
      const by = Math.floor(y / BLOCK);
      const c = palette[(bx * 7 + by * 13) % palette.length];
      px.set(c, (y * SIZE + x) * 4);
    }
  }
  const src = await sharp(px, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .webp({ lossless: true })
    .toBuffer();

  const colorsOf = async (buf) => {
    const raw = await sharp(buf).ensureAlpha().raw().toBuffer();
    const set = new Set();
    for (let i = 0; i < raw.length; i += 4) {
      set.add(raw[i] * 16777216 + raw[i + 1] * 65536 + raw[i + 2] * 256 + raw[i + 3]);
    }
    return set;
  };

  const srcColors = await colorsOf(src);
  const thumb = await encodeThumb(src, { pixelArt: true });
  const thumbColors = await colorsOf(thumb);
  const meta = await sharp(thumb).metadata();

  expect('픽셀아트 썸네일 256px 이하', meta.width <= 256 && meta.height <= 256, true);
  expect('픽셀아트 썸네일 보간 색 0개 (nearest 적용)', [...thumbColors].every((c) => srcColors.has(c)), true);

  // 판별력 자기검증 — 사진 경로(기본 커널)는 같은 입력에서 보간 색이 생겨야 한다.
  // 이게 통과 못 하면 위 테스트는 아무것도 증명하지 못한다.
  const photoThumb = await encodeThumb(src, { pixelArt: false });
  const photoColors = await colorsOf(photoThumb);
  expect('사진 경로는 보간 색 발생 (테스트 판별력 확인)', [...photoColors].every((c) => srcColors.has(c)), false);
}

console.log(failed === 0 ? '\n모든 테스트 통과' : `\n${failed}건 실패`);
process.exit(failed === 0 ? 0 : 1);
