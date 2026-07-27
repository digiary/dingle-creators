/**
 * jsDelivr 캐시 purge — takedown 런북 3단계용.
 *
 *   node tools/purge.mjs <태그> [authorId/packId]
 *
 * 해당 태그의 index.json(git 히스토리에서 조회)을 읽어 파일 목록을 얻은 뒤
 * purge.jsdelivr.net을 파일 단위로 호출한다. 태그를 로컬에서 지우기 전에 실행할 것.
 * [authorId/packId]를 주면 그 팩의 파일만, 없으면 태그의 모든 파일 + index.json.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [tag, packFilter] = process.argv.slice(2);
if (!tag) {
  console.error('사용법: node tools/purge.mjs <태그> [authorId/packId]');
  process.exit(1);
}

let index;
try {
  index = JSON.parse(execFileSync('git', ['show', `${tag}:index.json`], { cwd: ROOT, encoding: 'utf8' }));
} catch {
  console.error(`git에서 ${tag}:index.json 을 읽지 못했습니다 — 태그가 이미 지워졌으면 백업 index로 수동 purge 필요`);
  process.exit(1);
}

const urls = new Set();
for (const pack of index.packs) {
  if (packFilter && `${pack.authorId}/${pack.id}` !== packFilter) continue;
  urls.add(pack.cover);
  for (const a of pack.assets) urls.add(a);
  const author = index.authors.find((x) => x.id === pack.authorId);
  if (author) urls.add(author.avatar);
}
if (urls.size === 0) {
  console.error(packFilter ? `태그 ${tag}에 ${packFilter} 팩이 없습니다` : '파일 없음');
  process.exit(1);
}
// 인덱스 자체도 purge — CDN prefix는 아무 에셋 URL에서 유도
const cdnPrefix = [...urls][0].replace(/\/packs\/.*$/, '');
urls.add(`${cdnPrefix}/index.json`);

let ok = 0;
let failed = 0;
for (const url of urls) {
  const purgeUrl = url.replace('https://cdn.jsdelivr.net/', 'https://purge.jsdelivr.net/');
  try {
    const res = await fetch(purgeUrl);
    console.log(`${res.ok ? 'OK  ' : 'FAIL'} ${purgeUrl}`);
    res.ok ? ok++ : failed++;
  } catch (e) {
    console.log(`FAIL ${purgeUrl} — ${e.message}`);
    failed++;
  }
}
console.log(`\npurge 완료: 성공 ${ok}, 실패 ${failed}`);
process.exit(failed > 0 ? 1 : 0);
