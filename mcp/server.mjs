import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { checkConditions, measures, operators } from '../public/buy-conditions.mjs';
import { defaults } from '../portfolio.mjs';

const base = new URL(process.env.STOCK_REPLAY_BASE_URL || 'https://stock-replay-lab.johunsang.workers.dev');
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
if (base.username || base.password || (base.protocol !== 'https:' && !(loopback && base.protocol === 'http:'))) {
  throw Error('HTTPS 서비스 또는 로컬 HTTP 주소를 지정하세요.');
}
const notebookKey = process.env.STOCK_REPLAY_NOTEBOOK_KEY;
if (notebookKey && !/^[a-f0-9]{64}$/.test(notebookKey)) throw Error('보관함 연결 키 형식을 확인하세요.');
const server = new McpServer({ name: 'stock-replay', version: '1.0.0' });
const date = z.string().date().describe('YYYY-MM-DD');
const code = z.string().regex(/^[A-Z0-9]{6}$/);
const market = z.enum(['ALL', 'KOSPI', 'KOSDAQ']);
const join = z.enum(['all', 'any']);
const condition = z.object({
  field: z.string().describe('search_indicators가 반환한 field'),
  op: z.enum(['gte', 'lte', 'gt', 'lt']).optional(),
  value: z.number().finite().optional()
}).strict();
const rules = {
  conditions: z.array(condition).max(12).optional().describe('빈 배열은 매수 조건 없음. 생략 시 전일 종가 10,000원 이상'),
  conditionJoin: join.optional(), exitConditions: z.array(condition).max(12).optional(), exitJoin: join.optional(),
  rank: z.enum(['turnover', 'volume', 'gain', 'ratio', 'losers']).optional().describe('거래대금, 거래량, 상승률, 거래량 배수, 하락률 순'),
  slots: z.number().int().min(1).max(20).optional().describe('최대 보유 종목 수'),
  invest: z.number().min(1).max(100).optional().describe('투자 비중(%)'),
  take: z.number().min(0).max(1000).optional().describe('익절률(%), 0은 해제'),
  stop: z.number().min(0).max(99).optional().describe('손절률(양수 %), 0은 해제'),
  days: z.number().int().min(0).max(1250).optional().describe('최대 보유 거래일, 0은 해제')
};
const account = {
  start: date, end: date, market: market.optional(),
  symbols: z.array(code).max(100).optional().describe('관심 종목. 생략하거나 비우면 선택 시장 전체'),
  excluded: z.array(code).max(200).optional(), capital: z.number().int().min(1).max(1e12).optional().describe('시작 금액(원)'),
  fee: z.number().min(0).max(5).optional().describe('편도 수수료(%)'),
  tax: z.number().min(0).max(5).optional().describe('매도세(%)'),
  slip: z.number().min(0).max(5).optional().describe('슬리피지(%)')
};
const strategy = z.object({ ...account, ...rules }).strict();
const page = {
  query: z.string().trim().max(120).default(''),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(100).default(20)
};
function config(input) {
  const cfg = { ...defaults, ...input };
  checkConditions(cfg);
  return cfg;
}
async function api(path, body) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (path === '/api/notebook' && notebookKey) headers.Authorization = 'Bearer ' + notebookKey;
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(90000)
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw Error('HTTP ' + response.status + ' · ' + (error.error || '서비스 요청 실패'));
  }
  return response.json();
}
function register(name, description, inputSchema, action, readOnly = true) {
  server.registerTool(name, { description, inputSchema: z.object(inputSchema).strict(),
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly }
  }, async args => {
    try {
      const result = await action(args);
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  });
}
function paginate(rows, offset, limit) {
  return { total: rows.length, nextOffset: offset + limit < rows.length ? offset + limit : null,
    items: rows.slice(offset, offset + limit) };
}
function normalized(value) {
  return value.toLowerCase().replaceAll('kosdaq', '코스닥').replaceAll('kospi', '코스피').replace(/\s+/g, '');
}
register('search_stocks', '국내 종목을 코드·이름으로 검색하고 데이터 보유 기간을 조회합니다.', { ...page, market: market.default('ALL') },
  async ({ query, market, offset, limit }) => {
    const { stocks, info } = await api('/market/kr.json');
    const rows = Object.entries(stocks).filter(([code, s]) => (market === 'ALL' || s.market === market)
      && normalized(code + s.name).includes(normalized(query)))
      .map(([code, { name, market, start, end, count }]) => ({ code, name, market, start, end, bars: count }));
    return { archive: info, ...paginate(rows, offset, limit) };
  });
register('search_indicators', '매수·매도 조건의 지표 이름, 키, 범위, 사용 예를 찾습니다. 이벤트는 field만 필요합니다.', page,
  ({ query, offset, limit }) => {
    const rows = Object.entries(measures).filter(([key, m]) => normalized([key, m.name, m.group, m.index].join(' ')).includes(normalized(query)))
      .map(([field, m]) => ({ field, name: m.name, group: m.group, unit: m.unit, min: m.min, max: m.max,
        start: m.start, end: m.end, example: m.event ? { field } : { field, op: 'gte', value: m.initial } }));
    return { operators, ...paginate(rows, offset, limit) };
  });
function period(dates) {
  return { start: dates[0], end: dates.at(-1), tradingDays: dates.length };
}
const summaryUnits = 'ret·mdd는 비율(0.1 = 10%), 금액은 원';
register('backtest', '전일 조건과 순위를 다음 거래 가능 시가에 체결해 결과를 계산합니다. ' + summaryUnits, { strategy },
  async ({ strategy }) => {
    const result = await api('/api/portfolio', config(strategy));
    return { period: period(result.timeline.map(row => row.day)), summary: result.summary };
  });
register('replay_day', '동일 공식의 특정 거래일 체결, 보유 평가액, 다음 거래일 후보와 계좌를 조회합니다.', { strategy, day: date },
  async ({ strategy, day }) => {
    if (day < strategy.start || day > strategy.end) throw Error('조회일은 실험 기간 안에서 선택하세요.');
    const { timeline } = await api('/api/portfolio', config(strategy));
    const row = timeline.find(row => row.day === day);
    if (!row) throw Error('해당 날짜에 거래 세션이 없습니다.');
    return { day, equity: row.equity, cash: row.cash, nextCandidates: row.next,
      holdings: row.holdings.map(([code, value]) => ({ code, value })),
      trades: row.events.map(([code, side, quantity, price, reason]) => ({ code, side: side === 1 ? 'buy' : 'sell', quantity, price, reason })) };
  });
register('compare_strategies', '공통 기간·시장·금액·거래비용으로 공식 2~6개를 비교합니다. ' + summaryUnits, {
  account: z.object(account).strict(), formulas: z.array(z.object({ name: z.string().trim().min(1).max(60), ...rules }).strict()).min(2).max(6)
}, async ({ account, formulas }) => {
  const configs = formulas.map(({ name, ...rule }) => config({ ...account, ...rule }));
  const { dates, results } = await api('/api/compare', { base: config(account), formulas: configs });
  return { period: period(dates), results: results.map((result, i) => ({ name: formulas[i].name, summary: result.stats })) };
});
register('optimize_strategy', '최소 60거래일. 앞 70%에서 보유 한도·익절률을 탐색하고 뒤 30%에서 원본과 선정 공식을 검증합니다. ' + summaryUnits,
  { strategy, objective: z.enum(['return', 'drawdown']) }, ({ strategy, objective }) => api('/api/optimize', { ...config(strategy), objective }));
if (notebookKey) {
  register('list_formulas', '연결한 웹 공식함에 저장된 공식 목록을 가져옵니다.', {}, async () => ({ formulas: await api('/api/notebook') }));
  register('save_formula', '포트폴리오 공식을 검증하고 연결한 웹 공식함에 새 항목으로 저장합니다.',
    { name: z.string().trim().min(1).max(60), strategy }, async ({ name, strategy }) => {
      const cfg = config(strategy);
      await api('/api/portfolio', cfg);
      return api('/api/notebook', { name, cfg });
    }, false);
}
await server.connect(new StdioServerTransport());
