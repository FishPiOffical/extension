import Fishpi from 'fishpi/browser';
import { matchUrl, extensionEnvironment } from './environment';

async function activate() {
  // @ts-ignore
  const scriptSrc = new URL(import.meta.url);
  let token = '';
  if (location.host.includes('fishpi.cn')) {
    const { apiKey } = await fetch('/getApiKeyInWeb').then((r) => r.json())
    token = apiKey;
  }
  const jsItems = [`{{#Ids}}`];
  const themeItems = [`{{#Themes}}`];
  const userId = '{{#UserId}}';
  const extensionData = [`{{#ExtensionData}}`] as any[];
  const activationMap = new Map<any, Promise<void>>();

  async function activateExtension(item: any) {
    if (activationMap.has(item)) return activationMap.get(item);

    const promise = (async () => {
      const extension: any = extensionData.find((e: any) => e.id === item)!;
      if (extension?.matchUrls && extension.matchUrls.length > 0) {
        if (!extension.matchUrls.some((pattern: string) => matchUrl(pattern, location.href, location.pathname))) {
          return;
        }
      }

      if (extension?.dependencies && extension.dependencies.length > 0) {
        const deps = extension.dependencies.filter((id: any) => jsItems.includes(id));
        await Promise.all(deps.map((id: any) => activateExtension(id)));
      }

      try {
        const module = await import(`${scriptSrc.protocol}//${scriptSrc.host}/api/items/${item}.js?userId=${userId}`);
        const activate = module.activate;  // 获取导出的 activate 函数
        await activate?.(extensionEnvironment(extension, userId, scriptSrc.origin), document, new Fishpi(token));
      } catch (err) {
        console.error(`激活扩展 ${extension.name} 失败:`, err);
      }
    })();

    activationMap.set(item, promise);
    return promise;
  }

  jsItems.forEach(item => activateExtension(item));

  themeItems.forEach(async item => {
    const extension: any = extensionData.find((e: any) => e.id === item)!;
    if (extension?.matchUrls && extension.matchUrls.length > 0) {
      if (!extension.matchUrls.some((pattern: string) => matchUrl(pattern, location.href, location.pathname))) {
        return;
      }
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.id = `theme-${item}`;
    link.href = `${scriptSrc.protocol}//${scriptSrc.host}/api/items/${item}.css?userId=${userId}`;
    document.head.appendChild(link);
  });
}

activate();