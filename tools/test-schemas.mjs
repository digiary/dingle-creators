/** 스키마·화이트리스트 부정 케이스 테스트 — 잘못된 입력이 실제로 거부되는지 확인 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { isAllowedLink } from './validate.mjs';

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

console.log(failed === 0 ? '\n모든 테스트 통과' : `\n${failed}건 실패`);
process.exit(failed === 0 ? 0 : 1);
