import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { setImmediate } from 'node:timers/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ItemsController } = require('../release/dist/items/items.controller.js');
const market = 'https://market.example';
const origin = 'https://new.fishpi.cn';
function item(id, type, matchUrls = [], other = {}) {
  return { id, projectId: id + 300, type, name: 'project ' + id, status: 'approved',
    isEnabled: true, dependencies: [], matchUrls, ...other };
}

function responseRecorder() {
  const headers = {};
  let body;
  return {
    headers,
    get body() { return body; },
    res: {
      setHeader(name, value) { headers[name] = value; },
      type(t) { headers['Content-Type'] = t; return this; },
      send(text) { body = text; },
      status(code) { headers[':status'] = code; return this; },
      end() {},
    },
  };
}

async function runtimeOf(api, id = '42') {
  const rec = responseRecorder();
  await api.getRuntimeData(id, rec.res);
  return { headers: rec.headers, payload: JSON.parse(rec.body) };
}

async function harness(items, load = async () => {}) {
  const api = new ItemsController({ async getUserPurchases(id) { assert.equal(id, '42'); return items; } }, {});
  const runtime = await runtimeOf(api, '42');
  assert.equal(runtime.headers['Cache-Control'], 'no-store');
  assert.equal(runtime.headers['Access-Control-Allow-Origin'], '*');
  assert.equal(runtime.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(runtime.headers['Content-Type'], 'application/json');

  const web = responseRecorder();
  await api.getWebHost('42', web.res);
  const headers = web.headers;
  const source = web.body;
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(headers['Access-Control-Allow-Origin'], '*');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Content-Type'], 'application/javascript');
  assert.doesNotMatch(source, /getApiKeyInWeb/);
  assert.doesNotMatch(source, /__FISHPI_WEB_V3_ACCOUNT__/);
  assert.match(source, /runtime\.json/);

  const links = new Set();
  let fetchCalls = 0;
  const context = vm.createContext({ URL, console, location: new URL(origin + '/'), localStorage: {}, sessionStorage: {},
    window: {},
    fetch: async (url, init) => {
      fetchCalls++;
      assert.match(String(url), /^https:\/\/market\.example\/api\/items\/42\/runtime\.json\?t=\d+$/);
      assert.equal(init?.cache, 'no-store');
      return { ok: true, status: 200, json: async () => runtime.payload };
    },
    document: { head: { appendChild(link) { links.add(link); } },
      createElement(tag) { assert.equal(tag, 'link'); return { remove() { links.delete(this); } }; } } });
  const executed = [];
  const requests = [];
  const module = new vm.SourceTextModule(source, {
    context, initializeImportMeta(meta) { meta.url = market + '/api/items/42/web-v3.js'; },
    async importModuleDynamically(url) {
      assert.match(url, /^https:\/\/market\.example\/api\/items\/\d+\.js$/);
      const id = Number(new URL(url).pathname.split('/').pop().split('.')[0]);
      requests.push(id);
      const activate = await load(id);
      const imported = new vm.SyntheticModule(['activate'], function () {
        this.setExport('activate', (...args) => {
          assert.equal(args[2], undefined);
          assert.equal(typeof args[0].GM_getValue, 'function');
          assert.equal(typeof args[0].cloudStorage.getItem, 'function');
          executed.push(id);
          return activate?.(...args);
        });
      }, { context });
      await imported.link(() => {}); await imported.evaluate();
      return imported;
    },
  });
  await module.link(() => { throw new Error('Host import has a dependency'); });
  await module.evaluate();
  assert.equal(fetchCalls, 1);
  assert.deepEqual([...links], []);
  assert.deepEqual(requests, []);
  const controller = new AbortController();
  const host = module.namespace.createWebHost({ userId: '42', signal: controller.signal });
  return { host, controller, links, executed, requests, source, runtime: runtime.payload, factory: module.namespace.createWebHost };
}

test('server filters ownership selection, status and Web type; module imports are inert', async () => {
  const h = await harness([item(1, 'theme'), item(2, 'app-theme'), item(3, 'extension', [], { isEnabled: false }),
    item(4, 'extension', [], { status: 'pending', name: 'PRIVATE_VERSION' })]);
  assert.doesNotMatch(h.source, /PRIVATE_VERSION/);
  assert.deepEqual(h.runtime.webV3Items.map(i => i.id), [1]);
  assert.throws(() => h.factory({ userId: '43', signal: h.controller.signal }), /账号/);
  assert.equal(h.host.update(origin + '/'), 'ready');
  assert.deepEqual([...h.links].map(l => l.href), [market + '/api/items/1.css']);
  assert.deepEqual(h.requests, []);
  h.host.dispose(); assert.equal(h.links.size, 0);
  const empty = await harness([]);
  assert.equal(empty.host.update(origin), 'ready');
  assert.equal(empty.host.hadScripts(), false);
});

test('real origin, full URL/query/hash and pathname wildcards; styles enter and leave without reload', async () => {
  const h = await harness([item(1, 'theme', ['/cr']), item(2, 'theme', ['https://fishpi.cn/*']),
    item(3, 'theme', [origin + '/cr?t=*#here'])]);
  assert.equal(h.host.update(origin + '/cr?t=x#here'), 'ready');
  assert.deepEqual([...h.links].map(l => l.href), [market + '/api/items/1.css', market + '/api/items/3.css']);
  h.host.update(origin + '/cr?other'); assert.equal(h.links.size, 1);
  h.host.update(origin + '/cr?other'); assert.equal(h.links.size, 1);
  h.host.update(origin + '/home'); assert.equal(h.links.size, 0);
  h.controller.abort(); h.host.update(origin + '/cr'); assert.equal(h.links.size, 0);
});

test('pinned dependency version first, once per document, reload only when an executed script leaves', async () => {
  const h = await harness([item(1, 'extension', ['/cr*'], { dependencies: [{ id: 9999, projectId: 302 }] }),
    item(2, 'extension'), item(3, 'extension', ['https://fishpi.cn/*'])]);
  assert.equal(h.host.update(origin + '/cr'), 'ready');
  await setImmediate();
  assert.deepEqual(h.executed, [2, 1]);
  assert.equal(h.host.hadScripts(), true);
  h.host.update(origin + '/cr#later'); await setImmediate();
  assert.deepEqual(h.executed, [2, 1]);
  assert.equal(h.host.update(origin + '/other'), 'reload');
  assert.equal(h.host.update(origin + '/cr'), 'reload');
});

test('abort or leave during a delayed module import never starts the third-party script', async () => {
  for (const change of ['abort', 'leave', 'dispose']) {
    let release;
    const h = await harness([item(1, 'extension', ['/cr'])], () => new Promise(resolve => { release = resolve; }));
    h.host.update(origin + '/cr'); await setImmediate();
    assert.equal(h.host.hadScripts(), false);
    if (change === 'abort') h.controller.abort();
    else if (change === 'dispose') h.host.dispose();
    else h.host.update(origin + '/other');
    release(); await setImmediate();
    assert.deepEqual(h.executed, []);
  }
});

test('ownership is marked while activation is still in flight; dependency cycles do not stall unrelated scripts', async () => {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  const h = await harness([item(1,'extension',['/cr']), item(2,'extension',[],{ dependencies:[{projectId:303}] }),
    item(3,'extension',[],{ dependencies:[{projectId:302}] })], async () => () => hold);
  h.host.update(origin + '/cr'); await setImmediate();
  assert.deepEqual(h.executed, [1]);
  assert.equal(h.host.hadScripts(), true);
  assert.equal(h.host.update(origin + '/next'), 'reload');
  h.controller.abort(); assert.equal(h.host.hadScripts(), true);
  release(); await setImmediate();
});

test('runtime.json filters selections, maps pinned Web dependency versions and keeps drafts and other users out', async () => {
  const purchasesByUser = {
    '42': [
      item(1, 'extension', ['/cr'], { name: 'MINE', identifier: 'mine', dependencies: [{ id: 9999, projectId: 302 }] }),
      item(2, 'extension', [], { name: 'DEP', identifier: 'dep' }),
      item(3, 'extension', [], { isEnabled: false, name: 'DISABLED' }),
      item(4, 'extension', [], { status: 'pending', name: 'PRIVATE_VERSION' }),
      item(5, 'theme', ['/cr'], { name: 'THEME', identifier: 'theme' }),
      item(6, 'app-extension', [], { name: 'APP_ONLY' }),
      item(7, 'extension', [], { name: 'UNKNOWN_DEP', identifier: 'unknown_dep', dependencies: [{ id: 11, projectId: 999 }] }),
    ],
    '99': [item(8, 'extension', [], { name: 'OTHER_USER' })],
  };
  const requested = [];
  const api = new ItemsController({
    async getUserPurchases(id) { requested.push(id); return purchasesByUser[id] ?? []; },
  }, {});
  const { headers, payload } = await runtimeOf(api, '42');
  assert.deepEqual(requested, ['42']);
  assert.equal(headers['Access-Control-Allow-Origin'], '*');
  assert.equal(headers['Access-Control-Allow-Methods'], 'GET, OPTIONS');
  assert.equal(headers['Access-Control-Allow-Headers'], 'Content-Type');
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(payload.userId, '42');
  assert.deepEqual(payload.jsItems, [1, 2, 4, 7]);
  assert.deepEqual(payload.themeItems, [5]);
  assert.deepEqual(payload.extensionData.map(i => i.id), [1, 2, 4, 5, 6, 7]);
  assert.deepEqual(payload.extensionData[0], {
    id: 1, name: 'MINE', matchUrls: ['/cr'], identifier: 'mine', dependencies: [9999],
  });
  assert.deepEqual(payload.extensionData[1], {
    id: 2, name: 'DEP', matchUrls: [], identifier: 'dep', dependencies: [],
  });
  assert.deepEqual(payload.webV3Items, [
    { id: 1, name: 'MINE', identifier: 'mine', type: 'extension', matchUrls: ['/cr'], dependencies: [2] },
    { id: 2, name: 'DEP', identifier: 'dep', type: 'extension', matchUrls: [], dependencies: [] },
    { id: 5, name: 'THEME', identifier: 'theme', type: 'theme', matchUrls: ['/cr'], dependencies: [] },
    { id: 7, name: 'UNKNOWN_DEP', identifier: 'unknown_dep', type: 'extension', matchUrls: [], dependencies: [] },
  ]);
  assert.doesNotMatch(JSON.stringify(payload.webV3Items), /PRIVATE_VERSION|DISABLED|APP_ONLY|OTHER_USER/);
  const other = await runtimeOf(api, '99');
  assert.deepEqual(requested, ['42', '99']);
  assert.deepEqual(other.payload.jsItems, [8]);
  assert.doesNotMatch(JSON.stringify(other.payload), /MINE|PRIVATE_VERSION|THEME/);
});

test('runtime.json returns empty collections for unknown users and rejects invalid ids', async () => {
  const api = new ItemsController({ async getUserPurchases() { return []; } }, {});
  const { headers, payload } = await runtimeOf(api, '123');
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.deepEqual(payload, { userId: '123', jsItems: [], themeItems: [], extensionData: [], webV3Items: [] });
  const rec = responseRecorder();
  await assert.rejects(() => api.getRuntimeData('abc', rec.res), /用户标识无效/);
  await assert.rejects(() => api.getRuntimeData('12x', rec.res), /用户标识无效/);
  await assert.rejects(() => api.getRuntimeData('', rec.res), /用户标识无效/);
});

test('classic loader is a static module and no longer embeds or caches per-user data', async () => {
  const calls = [];
  const service = {
    getUserLoaderCache(key) { calls.push(['get', key]); return { content: 'CACHED_OLD', etag: '"old"' }; },
    setUserLoaderCache(...args) { calls.push(['set', ...args]); },
    getUserPurchases(id) { calls.push(['purchases', id]); return [item(1, 'extension', [], { name: 'CLASSIC_TEST' })]; },
  };
  const api = new ItemsController(service, { findById: async () => { calls.push(['findById']); return { id: '42' }; } });
  const first = responseRecorder();
  await api.getLoader('42', first.res);
  assert.equal(first.headers['Access-Control-Allow-Origin'], '*');
  assert.equal(first.headers['Content-Type'], 'application/javascript');
  assert.equal(first.headers['Cache-Control'], 'no-cache');
  assert.equal(first.headers['ETag'], undefined);
  assert.deepEqual(calls, []);
  assert.doesNotMatch(first.body, /CLASSIC_TEST|\{\{#|__FISHPI_WEB_V3_ACCOUNT__/);
  assert.match(first.body, /getApiKeyInWeb/);
  assert.match(first.body, /runtime\.json/);
  const second = responseRecorder();
  await api.getLoader('99', second.res, { query: { origin: 'https://fishpi.cn' }, headers: { 'if-none-match': 'W/"old"' } });
  assert.equal(second.body, first.body);
  assert.equal(second.headers['ETag'], undefined);
});

test('multiple matching route updates during import cannot execute the module twice', async () => {
  let resolve;
  const wait = new Promise(r => { resolve = r; });
  const h = await harness([item(1, 'extension', ['/cr*'])], () => wait);
  h.host.update(origin + '/cr'); await setImmediate();
  h.host.update(origin + '/other');
  h.host.update(origin + '/cr#returned'); await setImmediate();
  resolve(); await setImmediate();
  assert.deepEqual(h.executed, [1]);
  assert.equal(h.host.hadScripts(), true);
  assert.equal(h.host.update(origin + '/elsewhere'), 'reload');
});
