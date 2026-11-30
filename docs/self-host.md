# 로컬 실행과 데이터 준비

운영 데이터를 이용해 공식을 시험하려면 브라우저나 MCP에서 바로 시작할 수 있습니다. 이 문서는 시세와 계산 서버를 직접 관리하는 경우의 절차입니다. [웹 실험실](https://stock-replay-lab.johunsang.workers.dev/) · [MCP 연결 방법](integrations.md)

## 설치하고 테스트하기

Git과 Node.js 22.12 이상이 필요합니다. 데이터 준비에는 Python을 실행할 수 있는 `uv`도 필요합니다.

```sh
git clone https://github.com/johunsang/stock-replay.git
cd stock-replay
npm ci
npm test
```

테스트는 결제나 외부 계정 연결 없이 실행됩니다. 일봉 파일이 없는 복제본에서는 테스트용 가격 수열로 엔진을 검사합니다. 운영 서비스와 아래 준비 명령은 실제 시세를 사용합니다.

## 국내 일봉과 지수 준비하기

```sh
uv run --with duckdb python prepare_kr.py
npm run dev
```

터미널에 표시된 로컬 주소를 엽니다. 준비 스크립트는 실행 시점 공급처의 커밋을 고정하고 연도별 Git blob 해시를 확인합니다. 마지막 거래일에서 거슬러 5년을 추출하고 종목 일봉, 시장 전체 거래 자료, 매매 신호, KRX 지수 및 기본 공식 결과를 차례로 생성합니다. 이 명령을 다시 실행하면 시세가 수동 갱신됩니다. 첫 실행에는 외부 자료 다운로드와 디스크 공간이 필요합니다. [국내 일봉 원본](https://github.com/FinanceData/marcap) · [KRX 지수](https://index.krx.co.kr/)

| 위치 | 내용 |
| --- | --- |
| `data/raw/`, `data/index-cache/` | 원본 파일과 지수 수집 캐시 |
| `public/private/` | 계산 서버가 읽는 종목 일봉과 포트폴리오 자료. Worker는 외부의 직접 접근을 차단합니다. |
| `public/market/kr.json` | 자료의 시작일·종료일, 종목 코드·시장·유효 일봉 수 |
| `public/market/index-list.mjs` | 지표 검색과 조건 작성에 사용하는 지수 목록 |

미국 개별 종목 분석용 표본 20종도 추가할 수 있습니다. 원본 ZIP을 내려받아 `python3 prepare_us.py <ZIP경로>`를 실행합니다. 이 표본의 마지막 날짜는 2025-03-28입니다. [Zenodo 원본](https://doi.org/10.5281/zenodo.20192822)

## 결과를 재현할 때

- 데이터에는 신규 상장 종목과 중도에 자료가 끝난 종목도 있습니다. 시장을 이전한 종목은 마지막 시장으로 분류합니다. 모든 종목이 5년 전체에 걸쳐 매매 가능한 것은 아닙니다.
- 원본 OHLC와 거래량이 유효한 날을 사용합니다. 과거 가격 정정이나 갱신으로 결과가 바뀔 수 있으므로 비교 시 `kr.json`의 `info.revision`, 기간, 비용과 공식을 함께 기록하세요.
- 현금 배당은 제외합니다. 포트폴리오 모드는 보유 종목이 자료에서 사라진 뒤 회수액을 0원으로 가정합니다. 개별 종목 분석은 마지막 평가일 종가로 청산합니다.

## 자체 배포

데이터를 준비한 저장소에서 `wrangler.example.jsonc`를 `wrangler.jsonc`로 복사하고 자신의 Worker 이름과 바인딩을 설정합니다. Worker는 정적 자산, 개인 공식함용 SQLite Durable Object, 요청 제한 바인딩을 사용합니다. 배포할 Cloudflare 계정을 확인한 뒤 실행합니다.

```sh
npx wrangler deploy --dry-run --config wrangler.jsonc
npx wrangler deploy --config wrangler.jsonc
```

소스는 MIT로 공개합니다. 시세의 이용·재배포 조건은 각 공급처에서 확인하세요. 제목의 갈무리11과 본문의 Pretendard에는 각각의 글꼴 라이선스가 적용됩니다. [MIT](../LICENSE) · [갈무리](../public/fonts/Galmuri-LICENSE.txt) · [Pretendard](../public/fonts/Pretendard-LICENSE.txt)
