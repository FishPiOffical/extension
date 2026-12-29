import { extensionEnvironment, matchUrl } from './environment';

interface WebItem {
  id: number;
  type: 'extension' | 'theme';
  name: string;
  identifier?: string;
  matchUrls: string[];
  dependencies: number[];
}

interface WebV3Runtime {
  userId?: string;
  webV3Items?: WebItem[];
}

const scriptUrl = new URL(import.meta.url);
const scriptMatch = scriptUrl.pathname.match(/\/api\/items\/([^/]+)\/web-v3\.js$/);
const scriptUserId = scriptMatch ? decodeURIComponent(scriptMatch[1]) : '';

async function loadRuntimeItems(): Promise<WebItem[]> {
  if (!scriptUserId) return [];
  try {
    const response = await fetch(
      `${scriptUrl.origin}/api/items/${encodeURIComponent(scriptUserId)}/runtime.json?t=${Date.now()}`,
      { cache: 'no-store' },
    );
    if (!response.ok) return [];
    const runtime: WebV3Runtime = await response.json();
    return Array.isArray(runtime?.webV3Items) ? runtime.webV3Items : [];
  } catch {
    return [];
  }
}

const runtimeItems = await loadRuntimeItems();

export function createWebHost({ userId, signal }: { userId: string; signal: AbortSignal }) {
  if (userId !== scriptUserId) throw new Error('扩展账号已变化');
  const market = new URL(import.meta.url).origin;
  const scripts = new Map<number, WebItem>();
  const themes = new Map<number, HTMLLinkElement>();
  const started = new Map<number, Promise<boolean>>();
  let generation = 0;
  let disposed = false;
  let mustReload = false;

  function dispose() {
    disposed = true;
    generation++;
    signal.removeEventListener('abort', dispose);
    for (const link of themes.values()) link.remove();
    themes.clear();
  }

  function update(href: string): 'ready' | 'reload' {
    if (disposed || signal.aborted) return 'ready';
    if (mustReload) return 'reload';
    const page = new URL(href, location.href);
    if (page.origin !== location.origin) throw new Error('扩展页面地址已变化');
    const current = ++generation;
    const wanted = new Set<number>();
    for (const item of runtimeItems) {
      if (!item.matchUrls.length || item.matchUrls.some(pattern => matchUrl(pattern, page.href, page.pathname))) {
        wanted.add(item.id);
      }
    }
    for (const id of started.keys()) {
      if (!wanted.has(id)) {
        mustReload = true;
        return 'reload';
      }
    }

    for (const [id, link] of themes) {
      if (!wanted.has(id)) {
        link.remove();
        themes.delete(id);
      }
    }
    for (const item of runtimeItems) {
      if (item.type !== 'theme' || !wanted.has(item.id) || themes.has(item.id)) continue;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.crossOrigin = 'anonymous';
      link.referrerPolicy = 'no-referrer';
      link.href = market + '/api/items/' + item.id + '.css';
      themes.set(item.id, link);
      document.head.appendChild(link);
    }

    const work = new Map<number, Promise<boolean>>();
    function activate(item: WebItem, path: Set<number>): Promise<boolean> {
      if (path.has(item.id)) return Promise.resolve(false);
      const previous = started.get(item.id) ?? work.get(item.id);
      if (previous) return previous;
      const nextPath = new Set(path).add(item.id);
      const dependencies = item.dependencies.filter(id => scripts.has(id) && wanted.has(id));
      const task = (async () => {
        const dependenciesReady = await Promise.all(dependencies.map(id => activate(scripts.get(id)!, nextPath)));
        if (dependenciesReady.includes(false) || generation !== current) return false;
        const module = await import(market + '/api/items/' + item.id + '.js');
        if (generation !== current || typeof module.activate !== 'function') return false;
        const environment = extensionEnvironment(item, userId, market);
        // Store ownership before invoking the extension, including when it throws or navigates synchronously.
        let finish!: (ok: boolean) => void;
        const completion = new Promise<boolean>(resolve => { finish = resolve; });
        started.set(item.id, completion);
        try {
          await module.activate(environment, document, undefined);
          finish(true);
          return true;
        } catch (error) {
          finish(false);
          throw error;
        }
      })().catch(error => {
        console.warn('扩展未能启用：' + item.name, error);
        return false;
      });
      work.set(item.id, task);
      return task;
    }
    for (const item of scripts.values()) {
      if (wanted.has(item.id)) void activate(item, new Set());
    }
    return 'ready';
  }

  for (const item of runtimeItems) {
    if (item.type === 'extension') scripts.set(item.id, item);
  }
  if (signal.aborted) dispose();
  else signal.addEventListener('abort', dispose, { once: true });
  return { update, dispose, hadScripts: () => started.size > 0 };
}
