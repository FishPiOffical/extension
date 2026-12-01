import { readFileSync } from "fs";
import { join } from "path";

type LoaderVariant = 'loader' | 'web-v3';
const templates = new Map<LoaderVariant, string>();

export const loaderCode = (variant: LoaderVariant = 'loader') => {
  const cached = templates.get(variant);
  if (cached) return cached;
  const filename = variant + '.min.js';
  for (const dir of [join(__dirname, '../..'), process.cwd()]) {
    try {
      const source = readFileSync(join(dir, filename), 'utf-8');
      templates.set(variant, source);
      return source;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return '';
};

export const clearLoaderTemplateCache = () => templates.clear();

export const defaultAllowGlobals = [
  'crypto',
  'console',
  'customElements',
  'cloudStorage',
  'globalStorage',
  'devicePixelRatio',
  'fullscreen',
  'history',
  'indexedDB',
  'innerHeight',
  'innerWidth',
  'location',
  'localStorage',
  'name',
  'navigator',
  'origin',
  'outerHeight',
  'outerWidth',
  'pageXOffset',
  'pageYOffset',
  'screen',
  'screenX',
  'screenY',
  'screenLeft',
  'screenTop',
  'sessionStorage',
  'scrollbars',
  'scrollX',
  'scrollY',
  'atob',
  'alert',
  'btoa',
  'cancelAnimationFrame',
  'cancelIdleCallback',
  'fetch',
  'requestAnimationFrame',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'confirm',
  'createImageBitmap',
  'focus',
  'getComputedStyle',
  'getSelection',
  'open',
  'postMessage',
  'prompt',
  'requestIdleCallback',
  'scroll',
  'scrollBy',
  'scrollTo',
  'stop',
  'addEventListener',
  'removeEventListener',
  // GM Function export
  'GM_deleteValue',
  'GM_getValue',
  'GM_listValues',
  'GM_setValue',
  'GM_xmlhttpRequest',
  'GM_registerMenuCommand',
  'GM_addStyle',
  // msgbox export
  'msgbox',
]