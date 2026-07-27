/**
 * packs/ 검증 — CI(GitHub Action)와 로컬에서 같은 코드를 쓴다.
 *
 * 검사 항목:
 *  1. author.json / pack.json JSON Schema 검증
 *  2. id ↔ 폴더명 일치
 *  3. cover / avatar / assets 파일 실존
 *  4. 허용 확장자(png/jpg/jpeg/webp/gif/json — SVG 금지) 및 packs/ 내 잡파일 탐지
 *  5. 파일당·팩당 용량 상한
 *  6. SNS 링크 도메인 화이트리스트
 *  7. theme 팩의 theme.json 스키마 검증
 *  8. preview 썸네일 — 실존, 원본 에셋 대응, 용량 상한, 디코딩, 고아 파일(경고)
 *
 * original !== true 팩은 오류가 아니라 경고 — 인덱스 생성 단계에서 제외된다.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKS_DIR = path.join(ROOT, 'packs');

// ── 정책 상수 ──
// 공용 git 리포는 히스토리를 지울 수 없으므로 상한을 커밋 전에 낮게 잡는다.
// 픽셀 스티커 한 장은 보통 5~30KB — 아래 값도 이미 넉넉하다.
// GIF는 v1에서 받지 않는다 (내보내기 시 정지 프레임화 — 작가 의도와 결과물이 달라짐).
const KB = 1024;
const MB = 1024 * 1024;
export const SIZE_POLICY = {
  sticker: { perFile: 512 * KB, perPack: 8 * MB },
  keyring: { perFile: 512 * KB, perPack: 8 * MB },
  header: { perFile: 1 * MB, perPack: 8 * MB },
  background: { perFile: 2 * MB, perPack: 16 * MB },
  theme: { perFile: 1 * MB, perJson: 64 * KB, perPack: 4 * MB },
};
export const MAX_AVATAR_BYTES = 256 * KB;
export const MAX_COVER_BYTES = 1 * MB;
// 목록용 썸네일(preview/) — 배경은 사진성이라 상한을 올린다. 자동 화질 강등은 두지 않고
// 초과분은 여기서 에러로 잡아 운영자가 원본을 보고 판단하게 한다.
// 폴더 합계는 장당 상한 × 9로 유도한다 — 고정 합계를 따로 두면 장당 상한과 산술 충돌
// (48KB × 9 > 200KB)이 생겨 정상 팩이 이유 없이 거절된다.
export const MAX_PREVIEW_COUNT = 9;
export const PREVIEW_POLICY = {
  perFile: 32 * KB,
  perFileBackground: 48 * KB,
};
export const previewTotalCap = (perFileCap) => perFileCap * MAX_PREVIEW_COUNT;
const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.json']);

const fmtSize = (bytes) => (bytes >= MB ? `${bytes / MB}MB` : `${bytes / KB}KB`);

/** 타입·확장자별 파일 용량 상한 */
export function maxBytesFor(packType, ext) {
  const policy = SIZE_POLICY[packType];
  if (ext === '.json') return policy.perJson ?? 0;
  return policy.perFile;
}

// ── 실제 디코딩 검증 ──
// 확장자 검사만으로는 ".png로 이름만 바꾼 파일"을 못 막는다.
// sharp로 헤더 형식 대조 + 전체 디코딩까지 수행한다.
const EXT_TO_FORMAT = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' };

let sharpModule;
async function getSharp() {
  if (sharpModule === undefined) {
    try {
      sharpModule = (await import('sharp')).default;
    } catch {
      sharpModule = null;
    }
  }
  return sharpModule;
}

/** 이미지 파일 디코딩 검증 — 문제 없으면 null, 있으면 오류 메시지 반환 */
async function decodeError(file) {
  const sharp = await getSharp();
  if (!sharp) return undefined; // sharp 미설치 (호출부에서 경고 1회)
  const expected = EXT_TO_FORMAT[path.extname(file).toLowerCase()];
  if (!expected) return null;
  try {
    const meta = await sharp(file).metadata();
    if (meta.format !== expected) {
      return `확장자와 실제 형식 불일치 (${meta.format ?? 'unknown'})`;
    }
    await sharp(file).stats(); // 전체 디코딩 — 손상 파일 탐지
    return null;
  } catch {
    return '이미지 디코딩 실패 — 손상되었거나 이미지가 아님';
  }
}

/** links[].type별 허용 호스트 (www. 제거 후 비교). homepage는 https만 강제. */
export const LINK_HOST_ALLOWLIST = {
  x: ['x.com', 'twitter.com'],
  instagram: ['instagram.com'],
  postype: ['postype.com', '*.postype.com'],
  grafolio: ['grafolio.ogq.me'],
  pixiv: ['pixiv.net', '*.pixiv.net'],
  linktree: ['linktr.ee'],
  homepage: null,
};

export function isAllowedLink(type, url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const hosts = LINK_HOST_ALLOWLIST[type];
  if (hosts === undefined) return false;
  if (hosts === null) return true; // homepage: https 스킴만 강제
  const host = u.hostname.replace(/^www\./, '');
  return hosts.some((h) =>
    h.startsWith('*.') ? host === h.slice(2) || host.endsWith(h.slice(1)) : host === h
  );
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function buildValidators() {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  return {
    author: ajv.compile(readJson(path.join(ROOT, 'schema', 'author.schema.json'))),
    pack: ajv.compile(readJson(path.join(ROOT, 'schema', 'pack.schema.json'))),
    theme: ajv.compile(readJson(path.join(ROOT, 'schema', 'theme.schema.json'))),
  };
}

const fmtErrors = (errors) =>
  (errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message}`).join('; ');

/** 검증 실행 — { errors, warnings, packs: 유효 팩 메타 목록 } */
export async function validateRepo() {
  const validators = buildValidators();
  const errors = [];
  const warnings = [];
  const packs = [];

  if ((await getSharp()) === null) {
    warnings.push('sharp 미설치 — 이미지 디코딩 검증을 건너뜁니다 (npm install 필요)');
  }
  const checkDecode = async (file, label) => {
    const err = await decodeError(file);
    if (typeof err === 'string') {
      errors.push(`${label}: ${err}`);
      return false;
    }
    return true;
  };

  if (!existsSync(PACKS_DIR)) {
    errors.push('packs/ 디렉터리가 없습니다');
    return { errors, warnings, packs };
  }

  for (const authorDir of readdirSync(PACKS_DIR)) {
    const authorPath = path.join(PACKS_DIR, authorDir);
    if (!statSync(authorPath).isDirectory()) {
      errors.push(`packs/${authorDir}: 디렉터리가 아닌 항목`);
      continue;
    }
    const rel = (...p) => ['packs', authorDir, ...p].join('/');

    // author.json
    const authorFile = path.join(authorPath, 'author.json');
    if (!existsSync(authorFile)) {
      errors.push(`${rel('author.json')}: 없음`);
      continue;
    }
    let author;
    try {
      author = readJson(authorFile);
    } catch (e) {
      errors.push(`${rel('author.json')}: JSON 파싱 실패 — ${e.message}`);
      continue;
    }
    if (!validators.author(author)) {
      errors.push(`${rel('author.json')}: ${fmtErrors(validators.author.errors)}`);
      continue;
    }
    if (author.id !== authorDir) {
      errors.push(`${rel('author.json')}: id "${author.id}" ≠ 폴더명 "${authorDir}"`);
    }

    // avatar
    const avatarFile = path.join(authorPath, author.avatar);
    if (!existsSync(avatarFile)) {
      errors.push(`${rel(author.avatar)}: 아바타 파일 없음`);
    } else if (statSync(avatarFile).size > MAX_AVATAR_BYTES) {
      errors.push(`${rel(author.avatar)}: 아바타 ${fmtSize(MAX_AVATAR_BYTES)} 초과`);
    } else {
      await checkDecode(avatarFile, rel(author.avatar));
    }

    // links 도메인 화이트리스트 — 미스매치는 CI 에러 (조용히 버리면 작가 링크가 소리 없이 사라진다)
    for (const link of author.links ?? []) {
      if (!isAllowedLink(link.type, link.url)) {
        const hint = /grafolio\.naver\.com/i.test(link.url)
          ? ' (그라폴리오는 OGQ로 이관됨 — grafolio.ogq.me 주소로 바꿔주세요)'
          : '';
        errors.push(`${rel('author.json')}: 허용되지 않는 ${link.type} 링크 — ${link.url}${hint}`);
      }
    }

    // 팩 폴더들
    for (const entry of readdirSync(authorPath)) {
      const packPath = path.join(authorPath, entry);
      if (!statSync(packPath).isDirectory()) {
        if (entry !== 'author.json' && entry !== author.avatar) {
          errors.push(`${rel(entry)}: 허용되지 않는 파일 (author.json / avatar.png / 팩 폴더만 가능)`);
        }
        continue;
      }

      const packFile = path.join(packPath, 'pack.json');
      if (!existsSync(packFile)) {
        errors.push(`${rel(entry, 'pack.json')}: 없음`);
        continue;
      }
      let pack;
      try {
        pack = readJson(packFile);
      } catch (e) {
        errors.push(`${rel(entry, 'pack.json')}: JSON 파싱 실패 — ${e.message}`);
        continue;
      }
      if (!validators.pack(pack)) {
        errors.push(`${rel(entry, 'pack.json')}: ${fmtErrors(validators.pack.errors)}`);
        continue;
      }
      if (pack.id !== entry) {
        errors.push(`${rel(entry, 'pack.json')}: id "${pack.id}" ≠ 폴더명 "${entry}"`);
        continue;
      }

      // cover
      const coverFile = path.join(packPath, pack.cover);
      if (!existsSync(coverFile)) {
        errors.push(`${rel(entry, pack.cover)}: 커버 파일 없음`);
      } else if (statSync(coverFile).size > MAX_COVER_BYTES) {
        errors.push(`${rel(entry, pack.cover)}: 커버 ${fmtSize(MAX_COVER_BYTES)} 초과`);
      } else {
        await checkDecode(coverFile, rel(entry, pack.cover));
      }

      // assets 실존 + 타입별 용량 상한
      let totalBytes = 0;
      let assetsOk = true;
      for (const asset of pack.assets) {
        const assetFile = path.join(packPath, asset);
        if (!existsSync(assetFile)) {
          errors.push(`${rel(entry, asset)}: 에셋 파일 없음`);
          assetsOk = false;
          continue;
        }
        const size = statSync(assetFile).size;
        totalBytes += size;
        const limit = maxBytesFor(pack.type, path.extname(asset).toLowerCase());
        if (size > limit) {
          errors.push(`${rel(entry, asset)}: ${pack.type} 타입 파일당 ${fmtSize(limit)} 초과 (${fmtSize(size)})`);
          assetsOk = false;
        }
        if (!(await checkDecode(assetFile, rel(entry, asset)))) {
          assetsOk = false;
        }
      }
      const packLimit = SIZE_POLICY[pack.type].perPack;
      if (totalBytes > packLimit) {
        errors.push(`${rel(entry)}: ${pack.type} 타입 팩 전체 ${fmtSize(packLimit)} 초과`);
        assetsOk = false;
      }

      // assets/ 폴더에 pack.json에 없는 파일·비허용 확장자 탐지
      const assetsDir = path.join(packPath, 'assets');
      if (existsSync(assetsDir)) {
        const declared = new Set(pack.assets.map((a) => a.replace(/^assets\//, '')));
        for (const file of readdirSync(assetsDir)) {
          if (!ALLOWED_EXTENSIONS.has(path.extname(file).toLowerCase())) {
            errors.push(`${rel(entry, 'assets', file)}: 허용되지 않는 확장자`);
          } else if (!declared.has(file)) {
            errors.push(`${rel(entry, 'assets', file)}: pack.json assets에 선언되지 않은 파일`);
          }
        }
      }

      // preview 썸네일 (theme 외 타입 — theme의 preview는 스키마가 거부)
      const stem = (p) => path.basename(p).replace(/\.[^.]+$/, '');
      if (pack.type !== 'theme') {
        if (!Array.isArray(pack.preview) || pack.preview.length === 0) {
          warnings.push(`${rel(entry)}: preview 없음 — normalize.mjs를 실행하면 자동 생성됩니다 (인덱스에는 빈 배열로 실림)`);
        } else {
          const assetStems = new Set(pack.assets.map(stem));
          const perFileCap = pack.type === 'background' ? PREVIEW_POLICY.perFileBackground : PREVIEW_POLICY.perFile;
          let previewTotal = 0;
          for (const ref of pack.preview) {
            if (!assetStems.has(stem(ref))) {
              errors.push(`${rel(entry, ref)}: 대응하는 원본 에셋이 assets에 없음 (수동 지정 오타 의심)`);
            }
            const previewFile = path.join(packPath, ref);
            if (!existsSync(previewFile)) {
              errors.push(`${rel(entry, ref)}: 썸네일 파일 없음 — normalize.mjs 실행 필요`);
              continue;
            }
            const size = statSync(previewFile).size;
            previewTotal += size;
            if (size > perFileCap) {
              errors.push(`${rel(entry, ref)}: 썸네일 ${fmtSize(perFileCap)} 초과 (${fmtSize(size)})`);
            }
            await checkDecode(previewFile, rel(entry, ref));
          }
          const totalCap = previewTotalCap(perFileCap);
          if (previewTotal > totalCap) {
            errors.push(`${rel(entry, 'preview')}: 썸네일 합계 ${fmtSize(totalCap)} 초과 (${fmtSize(previewTotal)})`);
          }
        }
      }

      // preview/ 폴더의 고아 파일 — 에셋을 뺐을 때 남는다. 인덱스엔 안 실리지만 리포 용량을 먹는다.
      const previewDir = path.join(packPath, 'preview');
      if (existsSync(previewDir)) {
        const declaredPreviews = new Set((pack.preview ?? []).map((p) => p.replace(/^preview\//, '')));
        for (const file of readdirSync(previewDir)) {
          if (path.extname(file).toLowerCase() !== '.webp') {
            errors.push(`${rel(entry, 'preview', file)}: 썸네일은 webp만 허용`);
          } else if (!declaredPreviews.has(file)) {
            warnings.push(`${rel(entry, 'preview', file)}: pack.json preview에 없는 고아 썸네일 — 삭제 권장`);
          }
        }
      }

      // theme 팩: theme.json 스키마 검증
      if (pack.type === 'theme' && assetsOk) {
        const themeAsset = pack.assets.find((a) => a.endsWith('.json'));
        try {
          const theme = readJson(path.join(packPath, themeAsset));
          if (!validators.theme(theme)) {
            errors.push(`${rel(entry, themeAsset)}: ${fmtErrors(validators.theme.errors)}`);
            assetsOk = false;
          }
        } catch (e) {
          errors.push(`${rel(entry, themeAsset)}: JSON 파싱 실패 — ${e.message}`);
          assetsOk = false;
        }
      }

      // original 자가확인 — 인덱스 제외 대상 (CI 실패 아님)
      if (pack.original !== true) {
        warnings.push(`${rel(entry)}: original !== true — 인덱스에서 제외됩니다`);
        continue;
      }

      if (assetsOk) {
        packs.push({ authorId: authorDir, pack, dir: packPath, totalBytes });
      }
    }
  }

  return { errors, warnings, packs };
}

// CLI 실행
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { errors, warnings, packs } = await validateRepo();
  for (const w of warnings) console.warn(`WARN  ${w}`);
  for (const e of errors) console.error(`ERROR ${e}`);
  console.log(`\n유효 팩 ${packs.length}개, 경고 ${warnings.length}건, 오류 ${errors.length}건`);
  if (errors.length > 0) process.exit(1);
}
