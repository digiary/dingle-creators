/**
 * 제출 처리 원스톱 — 이슈 번호와 zip만 주면 배치·생성·정규화·검증까지 수행한다.
 *
 *   node tools/intake.mjs <이슈번호> <zip경로>
 *   node tools/intake.mjs --body-file <본문파일> <zip경로>   # gh 없이 테스트용
 *
 * 남는 수작업: zip 다운로드 → 이 명령 한 줄 → 눈으로 검수 → git push.
 *
 * 이슈 본문 계약 (Apps Script가 생성):
 *   <!-- dingle-submission --> 마커 뒤 ```json 펜스 블록에 아래 형태의 JSON.
 *   {
 *     "author": { "id", "name", "bio"?, "links"?: [{ "type", "url" }] },
 *     "pack":   { "id", "type", "title", "description"?, "license" }
 *   }
 *   연락처(이메일 등)는 블록 밖에 두어 커밋에 포함되지 않게 한다.
 *
 * zip 규칙:
 *   - 이미지(png/jpg/jpeg/webp)를 에셋으로 수집 (폴더 구조 무시, SVG/GIF 등은 건너뜀)
 *   - 파일명이 cover.* 인 이미지는 커버로 사용. 없으면 첫 에셋을 커버로 복제
 *   - 파일명이 avatar.* 인 이미지는 작가 아바타로 사용 (신규 작가일 때).
 *     없으면 이니셜 플레이스홀더를 생성 — 나중에 교체 가능
 *   - theme 타입은 theme.json 1개 필수 + 미리보기 이미지
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const today = new Date().toISOString().slice(0, 10);

const fail = (msg) => {
  console.error(`ERROR ${msg}`);
  process.exit(1);
};

// ── 인자 파싱 ──
const args = process.argv.slice(2);
let issueBody;
let zipPath;
if (args[0] === '--body-file') {
  issueBody = readFileSync(path.resolve(args[1]), 'utf8');
  zipPath = path.resolve(args[2] ?? fail('zip 경로가 필요합니다'));
} else {
  const issueNumber = Number(args[0]);
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) fail('사용법: node tools/intake.mjs <이슈번호> <zip경로>');
  zipPath = path.resolve(args[1] ?? fail('zip 경로가 필요합니다'));
  const out = execFileSync('gh', ['issue', 'view', String(issueNumber), '--json', 'body'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  issueBody = JSON.parse(out).body;
}
if (!existsSync(zipPath)) fail(`zip 없음: ${zipPath}`);

// ── 제출 JSON 추출 ──
const match =
  issueBody.match(/<!--\s*dingle-submission\s*-->\s*```json\s*\n([\s\S]*?)```/) ??
  issueBody.match(/```json\s*\n([\s\S]*?)```/);
if (!match) fail('이슈 본문에서 dingle-submission JSON 블록을 찾지 못했습니다');
let submission;
try {
  submission = JSON.parse(match[1]);
} catch (e) {
  fail(`제출 JSON 파싱 실패: ${e.message}`);
}
const { author, pack } = submission ?? {};
if (!author?.id || !pack?.id) fail('제출 JSON에 author.id / pack.id가 필요합니다');
if (!SLUG.test(author.id)) fail(`작가 슬러그 형식 오류: ${author.id}`);
if (!SLUG.test(pack.id)) fail(`팩 슬러그 형식 오류: ${pack.id}`);

const authorDir = path.join(ROOT, 'packs', author.id);
const packDir = path.join(authorDir, pack.id);

// ── author.json — 신규면 생성, 기존이면 보존 (프로필 갱신은 별도 수동 처리) ──
const authorFile = path.join(authorDir, 'author.json');
if (existsSync(authorFile)) {
  const existing = JSON.parse(readFileSync(authorFile, 'utf8'));
  if (existing.name !== author.name) {
    console.warn(`NOTE  기존 작가 프로필 유지 (기존 이름 "${existing.name}" ≠ 제출 "${author.name}") — 프로필 변경 요청이면 author.json을 직접 수정하세요`);
  }
} else {
  mkdirSync(authorDir, { recursive: true });
  writeFileSync(
    authorFile,
    JSON.stringify(
      {
        id: author.id,
        name: author.name ?? author.id,
        ...(author.bio ? { bio: author.bio } : {}),
        avatar: 'avatar.png',
        ...(Array.isArray(author.links) && author.links.length ? { links: author.links } : {}),
        joinedAt: today,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`NEW   ${path.relative(ROOT, authorFile)}`);
}

// ── zip 해제 → 에셋 수집 ──
const isUpdate = existsSync(packDir);
const zip = new AdmZip(zipPath);
const entries = zip
  .getEntries()
  .filter((e) => !e.isDirectory && !path.basename(e.entryName).startsWith('.'));

const sanitize = (name) => {
  const ext = path.extname(name).toLowerCase();
  let base = path
    .basename(name, path.extname(name))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-._]+$/, '');
  if (!base) base = 'asset';
  return `${base}${ext}`;
};

let coverEntry = null;
let avatarEntry = null;
let themeEntry = null;
const imageEntries = [];
const skipped = [];
for (const e of entries) {
  const base = path.basename(e.entryName);
  const ext = path.extname(base).toLowerCase();
  const stem = path.basename(base, ext).toLowerCase();
  if (base.toLowerCase() === 'theme.json') {
    themeEntry = e;
  } else if (IMAGE_EXTS.has(ext)) {
    if (stem === 'cover') coverEntry = e;
    else if (stem === 'avatar') avatarEntry = e;
    else imageEntries.push(e);
  } else if (ext !== '.json') {
    skipped.push(base);
  }
}
if (skipped.length) console.warn(`SKIP  비허용 파일 ${skipped.length}개 건너뜀: ${skipped.join(', ')}`);
if (imageEntries.length === 0) fail('zip에 사용할 이미지가 없습니다');
if (pack.type === 'theme' && !themeEntry) fail('theme 팩인데 zip에 theme.json이 없습니다');

// ── 배치 ──
const assetsDir = path.join(packDir, 'assets');
if (isUpdate) {
  console.log(`UPDATE 기존 팩 갱신: assets/ 전체 교체`);
  rmSync(assetsDir, { recursive: true, force: true });
}
mkdirSync(assetsDir, { recursive: true });

const assetRefs = [];
const used = new Set();
const writeAsset = (buf, name) => {
  let out = sanitize(name);
  for (let i = 2; used.has(out); i++) out = out.replace(/(\.[a-z]+)$/, `-${i}$1`);
  used.add(out);
  writeFileSync(path.join(assetsDir, out), buf);
  assetRefs.push(`assets/${out}`);
};
for (const e of imageEntries) writeAsset(e.getData(), e.entryName);
if (themeEntry) {
  writeFileSync(path.join(assetsDir, 'theme.json'), themeEntry.getData());
  assetRefs.unshift('assets/theme.json');
}

// 커버: 지정 파일 > 첫 이미지 복제
const coverExt = coverEntry
  ? path.extname(coverEntry.entryName).toLowerCase()
  : path.extname(assetRefs.find((a) => !a.endsWith('.json'))).toLowerCase();
const coverName = `cover${coverExt}`;
if (coverEntry) {
  writeFileSync(path.join(packDir, coverName), coverEntry.getData());
} else {
  const firstImage = assetRefs.find((a) => !a.endsWith('.json'));
  copyFileSync(path.join(packDir, firstImage), path.join(packDir, coverName));
  console.warn('NOTE  zip에 cover.* 가 없어 첫 에셋을 커버로 복제했습니다');
}

// ── 아바타: zip의 avatar.* > 이니셜 플레이스홀더 생성 (신규 작가만) ──
const hasAvatar = ['avatar.png', 'avatar.webp'].some((f) => existsSync(path.join(authorDir, f)));
if (!hasAvatar) {
  let avatarName;
  if (avatarEntry) {
    avatarName = `avatar${path.extname(avatarEntry.entryName).toLowerCase()}`;
    writeFileSync(path.join(authorDir, avatarName), avatarEntry.getData());
  } else {
    const sharp = (await import('sharp')).default;
    const initial = [...(author.name ?? author.id)][0].toUpperCase();
    const hue = [...author.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
      <rect width="256" height="256" fill="hsl(${hue},45%,82%)"/>
      <text x="128" y="128" font-family="sans-serif" font-size="120" fill="hsl(${hue},35%,35%)"
            text-anchor="middle" dominant-baseline="central">${initial}</text>
    </svg>`;
    avatarName = 'avatar.png';
    await sharp(Buffer.from(svg)).png().toFile(path.join(authorDir, avatarName));
    console.warn('NOTE  zip에 avatar.* 가 없어 이니셜 플레이스홀더를 생성했습니다 — 작가에게 아바타를 요청하세요');
  }
  const authorData = JSON.parse(readFileSync(authorFile, 'utf8'));
  if (authorData.avatar !== avatarName) {
    authorData.avatar = avatarName;
    writeFileSync(authorFile, JSON.stringify(authorData, null, 2) + '\n');
  }
}

// ── pack.json ──
const prev = isUpdate && existsSync(path.join(packDir, 'pack.json'))
  ? JSON.parse(readFileSync(path.join(packDir, 'pack.json'), 'utf8'))
  : null;
writeFileSync(
  path.join(packDir, 'pack.json'),
  JSON.stringify(
    {
      id: pack.id,
      type: pack.type,
      title: pack.title ?? pack.id,
      ...(pack.description ? { description: pack.description } : {}),
      cover: coverName,
      assets: assetRefs,
      license: pack.license ?? 'dingle-only',
      original: true, // 폼의 필수 체크박스 — 아래 리마인더 참조
      createdAt: prev?.createdAt ?? today,
      updatedAt: today,
    },
    null,
    2,
  ) + '\n',
);
console.log(`${isUpdate ? 'UPDATE' : 'NEW'}   ${path.relative(ROOT, path.join(packDir, 'pack.json'))} (에셋 ${assetRefs.length}개)`);

// ── 정규화 → 검증 ──
const run = (script, ...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', script), ...a], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (r.status !== 0) fail(`${script} 실패`);
};
run('normalize.mjs', path.relative(ROOT, authorDir));
run('validate.mjs');

console.log(`
완료. 남은 일:
  1. 육안 검수 — 1차 저작물인지, 팬아트가 섞이지 않았는지 (자동화 불가)
  2. git add packs/${author.id} && git commit && git push  → Action이 인덱스·태그·릴리스 생성`);
