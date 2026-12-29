<p align="center">
  <img width="200" src="./frontend/src/assets/logo.svg">
</p>

<h1 align="center">摸鱼派扩展集市</h1>
<p align="center">
  摸鱼派扩展集市是一个为<a href="https://fishpi.cn/" target="_blank">摸鱼派平台</a>提供插件分发和管理的系统，旨在为统一用户分发与使用鱼排专属扩展，提升摸鱼派的功能和用户体验。即刻访问：<a href="https://ext.adventext.fun/" target="_blank">鱼排扩展集市</a>
</p>
  
## ⚙️ 调试/运行

1. 执行 `npm install` 安装所有工程依赖。
2. 使用 Visual Studio Code 运行调试（直接按下`F5`即可），或执行 `npm run dev:backend` 启动后端开发服务器。
3. 执行 `npm run dev:frontend` 启动前端开发服务器，访问 `http://localhost:5173` 即可开始开发。
4. 或执行 `npm run dev` 同时启动后端和前端，访问 `http://localhost:5173` 也可开始开发。

## 使用

在网站上添加如下代码即可使用：

```html
<script type="module" src="https://ext.adventext.fun/api/items/<user_oId>/loader.js"></script>
```

### 新版 Web 站点

新版浏览器端用当前已登录用户的摸鱼派 oId 加载 `GET /api/items/:id/web-v3.js`。模块使用 ES module，导入时只提供工厂函数。用户在扩展集市的「已购作品」管理开启的脚本和主题。此入口选择已审核的 Web 版本，保留用户选定的版本和依赖；APP 商品有独立接口。

```js
const { createWebHost } = await import(
  'https://ext.adventext.fun/api/items/' + encodeURIComponent(userId) + '/web-v3.js'
)
const host = createWebHost({ userId, signal: controller.signal })
if (host.update(location.href) === 'reload') location.reload()
```

- 由宿主在登录恢复后加载，并在 SPA 导航结束时同步调用 `update(location.href)`。以 `/` 开头的匹配规则比较 pathname，完整网址比较真实 href（包括查询和片段）；`*` 代表任意字符。经典站的域名规则仅在经典站生效。
- `update` 返回 `ready` 时可以继续使用当前页面；离开一个正在运行且无法撤销的脚本的匹配范围时返回 `reload`，宿主应重新加载文档。主题随页面增减，匹配多个页面的同一脚本在文档内只启动一次。
- 离开账号时，宿主先从 `hadScripts()` 判断原文档中是否已运行过脚本，随后中止 signal 或调用 `dispose()`。已执行脚本时需要换新文档；只有主题时可在原文档中移除样式。尚未完成的旧导入不能激活。
- 这个入口与市场使用匿名跨域模块请求。接入站点不传登录令牌。扩展可用现有 GM、云存储及页面 DOM；旧版专用的已登录 `fishpi` SDK 在这里为 `undefined`。依赖它的扩展须先适配，页面结构和网址匹配也需按新版验证。
- 新版模块跟服务端一起部署，执行 `npm run build` 会在 release 生成 `web-v3.min.js` 及经典加载器。旧服务尚未提供新版入口时，宿主保留普通页面。可在构建后用 `NODE_PATH=./backend/node_modules node --experimental-vm-modules --test tests/web-v3.test.mjs` 运行两种加载器专项。

### 运行时数据与缓存

`/api/items/:id/loader.js` 与 `/api/items/:id/web-v3.js` 是不含用户数据的静态 ES 模块，可被 CDN 长期缓存。模块运行时从 `import.meta.url` 解析出用户 ID，并请求 `GET /api/items/:id/runtime.json?t=<时间戳>`（`cache: 'no-store'`）获取当前生效数据：

- `jsItems`：已启用的扩展版本 ID（经典加载器）。
- `themeItems`：已启用的主题版本 ID（经典加载器）。
- `extensionData`：已启用项目的 `id`、`name`、`matchUrls`、`identifier`、`dependencies`（经典加载器）。
- `webV3Items`：已审核且已启用的扩展/主题版本（`id`、`name`、`identifier`、`type`、`matchUrls`、`dependencies`，依赖 ID 已映射到当前启用版本）。

`runtime.json` 为公开接口（`Access-Control-Allow-Origin: *`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`）；未知用户返回空集合，非法用户 ID 返回 400。

缓存兼容：部署本版本前，ESA CDN 可能已按 JS 缓存旧的 `GET /api/items/<用户ID>/loader.js` 与 `web-v3.js`（约一年，忽略源站 `no-store`）。升级后需对 `/api/items/*` 的旧 JS 缓存做**一次性清理**，让客户端切换到新的静态模板；此后模板本身不再随用户数据变化，日常上下架或审核变更无需按用户逐个 Purge。

## 扩展开发

扩展分为基于 Javascript 的扩展和 CSS 的主题两大类，开发者可以根据需要选择开发类型。Javascript 脚本运行环境是在摸鱼派网站浏览器内，类似于油猴脚本的运行环境，提供了丰富的 API 供开发者使用。

### GM API

扩展可以调用部分 GM API 来实现一些特殊功能:

- `GM_xmlhttpRequest`：允许扩展 HTTP 请求，获取外部资源或与服务器通信。**不支持跨域**
- `GM_setValue`, `GM_getValue`, `GM_deleteValue`, `GM_listValues`：提供了一个简单的键值存储系统，允许扩展在用户浏览器中保存和读取数据。
- `GM_addStyle`：允许扩展动态添加 CSS 样式到页面中。
- `GM_registerMenuCommand`：允许扩展在用户界面中添加自定义菜单项，用户点击后可以触发扩展的特定功能。

有其他 GM API 的需求，可以通过 [GitHub Issues](https://github.com/fishpioffical/extension/issues) 提出。

### 内置对象

Javascript 运行时会注入一个全局对象 `fishpi`，提供了所有鱼排接口，并已关联登录用户。具体接口参考 [fishpi.js](https://fishpioffical.github.io/fishpi.js/classes/FishPi.html)。

### 云存储

扩展可以使用 `cloudStorage` 对象来存储和读取数据，数据会保存在云端，并且与用户账号绑定。接口与 `localStorage` 一样，但需注意接口皆是异步的（调用需 await 等待结果返回）。**不建议并发调用操作，可能导致数据丢失**。

若需要在多个扩展之间共享数据，可以使用 `globalStorage` 对象，接口同样与 `localStorage` 一样，但数据不与用户账号绑定，而是与扩展标识符（**需自行设置**）绑定。**同样不建议并发调用操作，可能导致数据丢失**。

### 依赖

扩展本身可以依赖于其他已经发布的扩展。 依赖关系会在加载时自动解析并加载，开发者无需担心加载顺序问题。但需要注意避免循环依赖。只需要在发布时，在依赖列表中选择添加依赖的扩展即可。

### msgbox

扩展可以使用 `msgbox` 对象来显示消息框，提供了 `alert`, `confirm`, `prompt` 三个方法，使用方式与浏览器原生的 `alert`, `confirm`, `prompt` 类似，返回值是 Promise，具有更好的用户体验和样式。