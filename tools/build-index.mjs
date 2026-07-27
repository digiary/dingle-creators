/**
 * index.json 생성 — 검증 통과한 팩만 포함, CDN 절대 URL을 박아 넣는다.
 * 앱은 경로를 조립하지 않고 이 URL을 그대로 쓴다.
 *
 *   node tools/build-index.mjs --tag packs-v3 [--repo digiary/dingle-creators] [--out index.json]
 *
 * CI(GitHub Action)가 태그를 만들기 직전에 실행한다. 손으로 실행·수정하지 말 것.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRepo } from './validate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const tag = opt('--tag');
const repo = opt('--repo', 'digiary/dingle-creators');
const outFile = path.resolve(ROOT, opt('--out', 'index.json'));
if (!tag || !/^packs-v\d+$/.test(tag)) {
  console.error('사용법: node tools/build-index.mjs --tag packs-vN [--repo user/repo] [--out index.json]');
  process.exit(1);
}

const CDN_BASE = `https://cdn.jsdelivr.net/gh/${repo}@${tag}`;
const cdnUrl = (...segments) => `${CDN_BASE}/${segments.join('/')}`;

const { errors, warnings, packs } = await validateRepo();
for (const w of warnings) console.warn(`WARN  ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`ERROR ${e}`);
  console.error('\n검증 실패 — 인덱스를 생성하지 않습니다');
  process.exit(1);
}

// 팩이 있는 작가만 인덱스에 올린다 (빈 프로필 노출 방지)
const authorsById = new Map();
const packEntries = [];

for (const { authorId, pack, totalBytes } of packs) {
  if (!authorsById.has(authorId)) {
    const author = JSON.parse(readFileSync(path.join(ROOT, 'packs', authorId, 'author.json'), 'utf8'));
    authorsById.set(authorId, {
      ...author,
      avatar: cdnUrl('packs', authorId, author.avatar),
      packIds: [],
    });
  }
  authorsById.get(authorId).packIds.push(pack.id);

  // 목록용 슬림 항목 — 에셋 전체 목록은 넣지 않는다 (인덱스 비대화 방지).
  // 상세 화면은 `${base}/pack.json`을 따로 받아 `${base}/{상대경로}`로 잇는다.
  const { assets, ...packMeta } = pack;
  packEntries.push({
    ...packMeta,
    authorId,
    cover: cdnUrl('packs', authorId, pack.id, pack.cover),
    base: cdnUrl('packs', authorId, pack.id),
    assetCount: assets.length,
    totalBytes,
  });
}

// aliases — 슬러그 변경 시 옛 참조를 현재 값으로 잇는다 (앱은 설치 기록·링크 조회 시 이 맵을 먼저 본다)
// 옛 슬러그가 현재 누군가의 슬러그와 충돌하면 CI 실패.
const aliases = { authors: {}, packs: {} };
{
  const currentAuthorIds = new Set(authorsById.keys());
  const currentPackRefs = new Set(packEntries.map((p) => `${p.authorId}/${p.id}`));
  for (const author of authorsById.values()) {
    for (const oldId of author.formerIds ?? []) {
      if (currentAuthorIds.has(oldId)) {
        console.error(`ERROR ${author.id}: formerId "${oldId}"가 현재 다른 작가 슬러그와 충돌`);
        process.exit(1);
      }
      aliases.authors[oldId] = author.id;
    }
  }
  for (const p of packEntries) {
    const authorRefs = [p.authorId, ...(authorsById.get(p.authorId).formerIds ?? [])];
    const packIds = [p.id, ...(p.formerIds ?? [])];
    for (const a of authorRefs) {
      for (const pk of packIds) {
        const ref = `${a}/${pk}`;
        if (ref === `${p.authorId}/${p.id}`) continue;
        if (currentPackRefs.has(ref)) {
          console.error(`ERROR ${p.authorId}/${p.id}: alias "${ref}"가 현재 다른 팩과 충돌`);
          process.exit(1);
        }
        if (aliases.packs[ref]) {
          console.error(`ERROR alias "${ref}"가 두 팩(${aliases.packs[ref]}, ${p.authorId}/${p.id})에서 중복`);
          process.exit(1);
        }
        aliases.packs[ref] = `${p.authorId}/${p.id}`;
      }
    }
  }
}

// 큐레이션 — curated.json의 authorId/packId 중 실존하는 것만 (takedown 후 잔존 항목은 경고·제외)
let curated = [];
try {
  const raw = JSON.parse(readFileSync(path.join(ROOT, 'curated.json'), 'utf8'));
  const valid = new Set(packEntries.map((p) => `${p.authorId}/${p.id}`));
  curated = (Array.isArray(raw.packs) ? raw.packs : []).filter((ref) => {
    if (valid.has(ref)) return true;
    console.warn(`WARN  curated.json: 존재하지 않는 팩 제외 — ${ref}`);
    return false;
  });
} catch {
  console.warn('WARN  curated.json 없음 또는 파싱 실패 — 큐레이션 비움');
}

// 결정적 출력 — 같은 내용이면 같은 바이트 (불필요한 index 커밋 방지)
const byId = (a, b) => a.id.localeCompare(b.id);
const index = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  tag,
  curated,
  aliases,
  authors: [...authorsById.values()].sort(byId),
  packs: packEntries.sort((a, b) => a.authorId.localeCompare(b.authorId) || byId(a, b)),
};

writeFileSync(outFile, JSON.stringify(index, null, 2) + '\n');
console.log(`index.json 생성: 작가 ${index.authors.length}명, 팩 ${index.packs.length}개, 태그 ${tag}`);
