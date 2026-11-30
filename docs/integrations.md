# MCP와 공식 실행 API

MCP는 채팅에서 새 공식을 만들고 조건을 바꾸며 실험할 때 사용합니다. 읽기 전용 HTTP API는 이미 저장한 공식을 서버나 대시보드에서 같은 설정으로 다시 실행할 때 사용합니다. [웹에서 첫 공식 만들기](web-guide.md)

## MCP 설치와 첫 질문

Git, Node.js 22.12 이상, Codex CLI가 있는 터미널에서 실행합니다. 기본 연결 대상은 운영 주가연구소입니다. 로컬 시세 준비 없이 시작할 수 있습니다.

```sh
git clone https://github.com/johunsang/stock-replay.git
cd stock-replay
npm ci
codex mcp add stock-replay -- node "$PWD/mcp/server.mjs"
codex mcp get stock-replay
```

새 Codex 대화에서 아래처럼 요청해 보세요.

> 주가연구소에서 삼성전자 종목 코드와 일봉 기간을 확인해 줘. 2024년 1월 2일부터 12월 30일까지 1,000만 원으로 5일선이 20일선을 상향 돌파하면 사고 하향 돌파하면 팔아. 보유 한도는 5개, 익절과 손절은 0으로 두고 최종 자금과 매수·매도 횟수를 보여 줘.

이 예제는 삼성전자 한 종목만 허용하고 주문당 예산은 계좌의 5분의 1로 설정합니다. 기본 비용으로 실행한 결과는 **9,669,261원**, **매수 7회·매도 7회**였습니다. 이어서 “같은 공식의 2024년 1월 3일 계좌와 체결 내역을 보여 줘”라고 요청할 수 있습니다.

| 도구 | 입력과 결과 |
| --- | --- |
| `search_stocks` | 이름·코드·시장으로 검색해 종목별 자료 기간과 유효 일봉 수를 확인합니다. |
| `search_indicators` | ‘골든크로스’, ‘코스피 200’ 등을 검색해 조건 필드와 단위·범위·사용 예를 받습니다. |
| `backtest` | `strategy`를 받아 기간·거래일 수·계좌 요약을 계산합니다. |
| `replay_day` | 같은 `strategy`와 거래일 `day`로 체결 사유·수량·가격·현금·보유액·다음 후보를 조회합니다. |
| `compare_strategies` | 공통 계좌 `account`와 이름 붙인 `formulas` 2~6개로 비교합니다. |
| `optimize_strategy` | 최소 60거래일의 `strategy`와 목표 `return` 또는 `drawdown`을 받아 탐색·검증 결과를 돌려줍니다. |
| `list_formulas`, `save_formula` | 웹 공식함 연결 키를 설정한 경우 목록 조회와 새 공식 저장에 사용합니다. |

### 익절률 비교를 직접 호출하기

다음 JSON은 README의 결과를 재현하는 `compare_strategies`의 **도구 인자**입니다. `market`은 `KOSPI`, `KOSDAQ`, `ALL` 중에서 고릅니다. `symbols`를 비우면 전체 시장, `excluded`에 코드를 넣으면 해당 종목을 제외합니다.

```json
{
  "account": {
    "market": "KOSDAQ", "start": "2024-01-02", "end": "2024-12-30",
    "capital": 10000000, "fee": 0.015, "tax": 0.2, "slip": 0.05
  },
  "formulas": [
    {
      "name": "익절 5%", "rank": "turnover", "slots": 5, "take": 5,
      "conditions": [{"field": "close", "op": "gte", "value": 10000}]
    },
    {
      "name": "익절 10%", "rank": "turnover", "slots": 5, "take": 10,
      "conditions": [{"field": "close", "op": "gte", "value": 10000}]
    }
  ]
}
```

전일 종가처럼 숫자를 비교하는 조건은 `field`, `op`, `value`를 사용합니다. 골든크로스 같은 사건은 `{"field":"gold5_20"}`만 넣습니다. `conditions: []`는 순위만 적용하고, `conditions`를 생략하면 기본 전일 종가 1만 원 이상이 적용됩니다. 입력의 `take: 5`는 5%입니다. 출력 수익률 `ret`과 최대 낙폭 `mdd`는 비율이므로 0.10이 10%입니다. API의 낙폭은 양의 크기이며 웹은 하락 방향을 음수로 표시합니다.

### 다른 클라이언트와 개인 공식함 연결

stdio를 지원하는 MCP 클라이언트의 서버 설정 예시입니다. `args`의 경로를 실제 복제한 저장소의 절대 경로로 바꾸세요.

```json
{
  "mcpServers": {
    "stock-replay": {
      "command": "node",
      "args": ["/absolute/path/to/stock-replay/mcp/server.mjs"]
    }
  }
}
```

기본 6개 도구는 키 없이 사용할 수 있습니다. 웹 공식함을 함께 쓰려면 브라우저에서 공식을 한 번 저장한 뒤 **내 공식함 → 보관함 연결**에서 현재 키를 확인하세요. MCP 클라이언트의 서버 환경 변수에 `STOCK_REPLAY_NOTEBOOK_KEY`를 비밀 값으로 등록하고 서버를 다시 연결하면 보관함 도구 2개가 추가됩니다. 자체 서버는 `STOCK_REPLAY_BASE_URL`에 HTTPS 주소나 로컬 주소(예: `http://127.0.0.1:8787`)를 지정합니다.

## 공식 저장과 읽기 전용 API

1. 웹에서 실험이 완료되면 **＋ 공식 저장**으로 이름을 붙입니다. **내 공식함 → API 주소**에서 해당 공식의 주소를 복사합니다.
2. **전략 API → 읽기 키 발급·교체**에서 키를 발급합니다. 발급한 키는 내 서비스의 비밀 저장소에 보관합니다. 교체하면 이전 읽기 키는 즉시 만료됩니다.
3. 아래 두 환경 변수를 호출할 서버에 설정한 뒤 실행합니다. `FORMULA_API_URL`에는 복사한 **전체 주소**, `STRATEGY_READ_KEY`에는 **읽기 키**를 넣습니다.

```sh
curl --fail-with-body \
  -H "Authorization: Bearer $STRATEGY_READ_KEY" \
  "$FORMULA_API_URL"
```

| 저장한 공식 | 응답에서 볼 값 |
| --- | --- |
| 포트폴리오 | `formula`에 설정, `period`에 실제 거래 기간, `summary`에 최종 평가액·손익·수익률·낙폭·체결 수가 있습니다. |
| 개별 종목 | `training`과 `validation`이 기간을 나타냅니다. `strategy`와 `buyAndHold`에서 전략과 단순 보유의 수익률·낙폭·샤프지수·체결 수를 비교합니다. |

**401**이면 보관함 연결 키와 읽기 키를 바꾸어 쓰지 않았는지, 읽기 키를 교체했는지 확인합니다. **404**이면 공식 주소와 보관함이 일치하는지 확인합니다. 읽기 전용 API는 보관함당 하루 100회이며 UTC 자정(한국 시간 오전 9시)에 초기화됩니다. **429**는 단기 요청 제한에서도 발생하므로 잠시 후 다시 시도하세요. 보관함은 공식을 최대 40개 저장합니다.
