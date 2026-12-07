# dingle-creators

디지어리 **작가 공유소** 데이터 리포. 작가들이 만든 스티커·배경·키링·헤더·테마 팩을 보관하고,
GitHub Action이 검증 후 `index.json`을 생성해 태그 릴리스로 배포한다.
앱은 jsDelivr(`@{tag}`)에서 인덱스를 읽는다. 서버·DB·계정 없음.

## 구조

```
packs/
  {authorId}/            ← 작가 슬러그 (소문자·숫자·하이픈)
    author.json          ← 작가 프로필 (schema/author.schema.json)
    avatar.png
    {packId}/            ← 팩 슬러그
      pack.json          ← 팩 메타 (schema/pack.schema.json)
      cover.png
      assets/            ← png/jpg/webp/gif/json만. SVG 금지
index.json               ← Action이 자동 생성. 손으로 수정 금지
schema/                  ← JSON Schema 3종
docs/GUIDELINES.md       ← 작가용 규격 문서
```

## 규칙 요약

- 팩은 하나의 `type`만 갖는다: `sticker` / `background` / `keyring` / `header` / `theme`
- `theme` 팩의 assets는 `theme.json` 1개 + 미리보기 이미지
- **정지 이미지만** (png/jpg/webp) — SVG는 스크립트 벡터, GIF는 내보내기 시 정지 프레임화 때문에 금지
- `original`은 `true`만 허용 — 1차 저작물이 아니면 커밋하지 않는다
- 확장자 검사에 더해 **sharp로 실제 디코딩 검증** — 이름만 바꾼 파일 차단 (`tools/validate.mjs`)
- SNS 링크는 타입별 도메인 화이트리스트로 검증하며, 미스매치는 CI 에러
- 라이선스 조항: `docs/LICENSES.md` / 팩 내리기 절차: `docs/TAKEDOWN_RUNBOOK.md`
- **슬러그 변경**: 폴더명·id를 바꾼 뒤 옛 슬러그를 `formerIds`에 남긴다 →
  index.json의 `aliases`로 들어가 기존 설치 기록·링크가 계속 동작한다. 충돌은 CI가 잡는다

### 용량 상한 (파일당 / 팩 전체)

| type | 파일당 | 팩 전체 |
|---|---|---|
| sticker / keyring | 512KB | 8MB |
| header | 1MB | 8MB |
| background | 2MB | 16MB |
| theme | json 64KB, 이미지 1MB | 4MB |

커버 1MB, 아바타 256KB. 공용 git 리포는 히스토리를 지울 수 없으므로 상한은 커밋 전에 막는다.

**목록용 썸네일(`preview/`)**: 팩당 최대 9장, 256px webp — `normalize.mjs`가 자동 생성
(스티커·키링은 nearest+lossless, 그 외는 기본 커널+작은 쪽). 장당 32KB(배경은 48KB),
폴더 합계는 장당 상한 × 9 (스티커 288KB / 배경 432KB). 자동 화질 강등은 없다 —
초과분은 CI 에러로 잡아 운영자가 판단한다. theme 팩은 썸네일 대신 인덱스 생성 시
`swatch`(대표 색 4개)가 자동 추출된다.

## 운영 절차 (제출 처리)

권장 리듬: **하루 1회**, 정해진 시간에. 작가 안내는 "영업일 기준 1~2일 내 반영".
커밋·푸시는 자유롭게 — 푸시마다 Action이 인덱스·태그·릴리스를 자동 생성한다.

```bash
# 제출 이슈 번호와 zip만 주면 배치·author/pack.json 생성·정규화·검증까지 자동
node tools/intake.mjs <이슈번호> <zip경로>

# 남은 일: 육안 검수 (1차 저작물 여부 — 자동화 불가) → push
git add packs/{authorId} && git commit -m "pack: {packId}" && git push
```

## 로컬 검증

```bash
npm install
npm run validate          # packs/ 전체 검증 (CI와 동일 코드)
npm test                  # 스키마 부정 케이스 테스트
```

`packs/haepi-bear`, `packs/mono-paper`는 형식 참고용 샘플이다.
