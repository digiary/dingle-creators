# Takedown 런북 — 팩 내리기 (저작권 신고 / 작가 요청)

jsDelivr는 **태그마다 영구 URL**이 생긴다. 폴더를 지우고 새 태그를 만들어도
`@packs-v11` 같은 옛 태그로는 파일이 계속 서빙된다. 아래 4단계를 **전부** 수행해야 한다.

## 절차

### 1. 폴더 삭제 + 새 태그
```bash
git rm -r packs/{authorId}/{packId}      # 작가 전체를 내릴 땐 packs/{authorId}
git commit -m "takedown: {packId} (사유 요약)"
git push
# → Action이 index.json 재생성 + 새 태그/릴리스 생성
```

### 2. 문제가 된 팩이 포함된 **모든 옛 태그와 GitHub Release 삭제**
이 단계가 빠지면 1단계가 무의미하다. 해당 팩이 처음 들어온 태그부터 직전 태그까지 전부.

```bash
# 포함 태그 확인 (팩이 존재했던 태그 나열)
git tag --contains $(git log --diff-filter=A --format=%H -1 -- "packs/{authorId}/{packId}/pack.json")

# 태그 삭제 (로컬 + 원격)
git tag -d packs-vN
git push origin :refs/tags/packs-vN

# GitHub Release 삭제
gh release delete packs-vN --yes
```

> 앱은 최신 태그를 Releases API로 조회하므로, 옛 릴리스를 지워도 정상 동작한다.
> 로컬에 옛 태그를 캐시한 앱은 다음 태그 조회 성공 시 최신으로 넘어온다.

### 3. jsDelivr 캐시 purge
태그를 지워도 CDN 엣지 캐시에는 남아 있을 수 있다. 파일 단위로 purge한다.

```
https://purge.jsdelivr.net/gh/{user}/dingle-creators@{태그}/{파일경로}
```

최소한 삭제한 태그들의 `index.json`과 해당 팩의 에셋 경로 전부에 대해 호출.
(스크립트: `node tools/purge.mjs {authorId}/{packId} packs-vN` — 3단계 Action 작업에서 함께 작성)

### 4. 한계 인지 + 기록
- **이미 설치한 사용자의 로컬 파일은 회수할 수 없다.** (docs/LICENSES.md에 작가 대상으로 명시됨)
- **git 히스토리(클론)에는 blob이 남는다.** 완전 제거는 history rewrite가 필요하지만,
  모든 태그가 깨지고 CDN 캐시와 엉키므로 **법적 요구가 있는 경우에만** 최후 수단으로 검토한다.
  CDN·앱 표면에서의 제거는 1~3단계로 충분하다.
- 처리 내역을 issue로 남긴다: 사유, 신고자(비공개), 삭제한 태그 목록, purge 완료 여부.

## 참고: 태그 빈도

태그는 푸시마다 Action이 자동 생성한다. 태그가 많아져도 takedown 부담은
2단계의 태그 목록 조회 + `gh release delete` 루프로 처리되므로 문제되지 않는다.
운영 리듬(하루 1회 검토·푸시)상 실제 태그도 하루 최대 1~2개 수준이다.
