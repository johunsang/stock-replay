import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = fileURLToPath(new URL('./server.mjs', import.meta.url));
async function connect(t, env) {
  const client = new Client({ name: 'integration-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env }));
  t.after(() => client.close());
  return client;
}
test('stdio exposes public tools and returns usable event and numeric condition keys', async t => {
  const client = await connect(t, {});
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(),
    ['backtest', 'compare_strategies', 'optimize_strategy', 'replay_day', 'search_indicators', 'search_stocks']);
  for (const [query, expected] of [['전일 종가', { field: 'close', op: 'gte', value: 10000 }], ['상한가', { field: 'limitUp' }]]) {
    const r = await client.callTool({ name: 'search_indicators', arguments: { query } });
    assert.deepEqual(r.structuredContent.items[0].example, expected);
  }
});
test('notebook writes follow validation, keep credentials scoped, replay and API failures surface', async t => {
  const requests = [];
  const service = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ path: req.url, authorization: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    if (body?.start === '2010-01-01') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '보관 기간 밖' }));
    } else if (req.url === '/api/notebook') {
      res.end(JSON.stringify(body ? { id: 'test-formula' } : []));
    } else {
      res.end(JSON.stringify({ summary: { ret: 0 }, timeline: [
        { day: '2024-01-02', cash: 900, equity: 1000, holdings: [['005930',100]], events: [['005930',1,1,100,'전일 1위']], next: ['005930'] }
      ] }));
    }
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  t.after(() => new Promise(resolve => service.close(resolve)));
  const key = 'a'.repeat(64);
  const client = await connect(t, { STOCK_REPLAY_BASE_URL: 'http://127.0.0.1:' + service.address().port, STOCK_REPLAY_NOTEBOOK_KEY: key });
  const strategy = { start: '2024-01-01', end: '2024-04-30', conditions: [{ field: 'gold5_20' }], take: 7 };
  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.equal((await call('save_formula', { name: '골든크로스', strategy })).structuredContent.id, 'test-formula');
  assert.equal(requests[0].path, '/api/portfolio');
  assert.equal(requests[0].authorization, undefined);
  assert.deepEqual(requests[1].body.cfg, requests[0].body);
  assert.deepEqual(requests[1].body.cfg.conditions, strategy.conditions);
  assert.equal(requests[1].authorization, 'Bearer ' + key);
  assert.deepEqual((await call('list_formulas', {})).structuredContent.formulas, []);
  const replay = await call('replay_day', { strategy, day: '2024-01-02' });
  assert.equal(replay.structuredContent.trades[0].side, 'buy');
  assert.equal((await call('replay_day', { strategy, day: '2024-01-06' })).isError, true);
  const before = requests.length;
  const invalid = await call('save_formula', { name: '오류', strategy: { ...strategy, start: '2010-01-01' } });
  assert.match(invalid.content[0].text, /400.*보관 기간 밖/);
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).path, '/api/portfolio');
});
