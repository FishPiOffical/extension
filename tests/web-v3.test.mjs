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

async function harness(items, load = async () => {}) {
  const headers = {};
  let source;
  const res = {
    setHeader(name, value) { headers[name] = value; },
    type(t) { headers['Content-Type'] = t; return this; },
    send(text) { source = text; },
  };
  const api = new ItemsController({ async getUserPurchases(id) { assert.equal(id, '42'); return items; } }, {});
  await api.getWebHost('42', res);
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(headers['Access-Control-Allow-Origin'], '*');
  assert.equal(headers['Content-Type'], 'application/javascript');
  assert.doesNotMatch(source, /getApiKeyInWeb/);
  const links = new Set();
  const context = vm.createContext({ URL, console, location: new URL(origin + '/'), localStorage: {}, sessionStorage: {},
    window: {}, document: { head: { appendChild(link) { links.add(link); } },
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
  assert.deepEqual([...links], []);
  assert.deepEqual(requests, []);
  const controller = new AbortController();
  const host = module.namespace.createWebHost({ userId: '42', signal: controller.signal });
  return { host, controller, links, executed, requests, source, factory: module.namespace.createWebHost };
}

test('server filters ownership selection, status and Web type; module imports are inert', async () => {
  const h = await harness([item(1, 'theme'), item(2, 'app-theme'), item(3, 'extension', [], { isEnabled: false }),
    item(4, 'extension', [], { status: 'pending', name: 'PRIVATE_VERSION' })]);
  assert.doesNotMatch(h.source, /PRIVATE_VERSION/);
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

test('classic keeps its own loader, account substitution and conditional cache', async () => {
  const items = { getUserLoaderCache: () => undefined, setUserLoaderCache() {},
    getUserPurchases: () => [item(1, 'extension', [], { name: 'CLASSIC_TEST' })] };
  const api = new ItemsController(items, { findById: async id => ({ id }) });
  const headers = {};
  let source;
  const res = { setHeader(name, value) { headers[name] = value; }, send(value) { source = value; } };
  await api.getLoader('42', res, { query: {}, headers: {} });
  assert.equal(headers['Cache-Control'], 'no-cache');
  assert.ok(headers.ETag);
  assert.match(source, /CLASSIC_TEST/);
  assert.match(source, /getApiKeyInWeb/);
  assert.doesNotMatch(source, /\{\{#|__FISHPI_WEB_V3_ACCOUNT__/);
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
