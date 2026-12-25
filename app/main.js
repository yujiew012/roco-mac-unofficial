// 洛克王国非官方 Mac 客户端，与腾讯无关：用 Ruffle 运行官方页游，只加载官方服务器的内容，不修改游戏和通信协议
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, screen, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { startProxy } = require('./proxy');

const START_URL = 'https://17roco.qq.com/';
const GAME = { width: 960, height: 560 }; // 官网里游戏框的固定尺寸
// 清晰度：渲染分辨率相对游戏原始 960×560 的倍数，越高越清晰，显卡负担也越重
const LEVELS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const DEV_RUFFLE = path.join(__dirname, '..', 'node_modules', '@ruffle-rs', 'ruffle');
const RUFFLE_DIR = app.isPackaged ? path.join(__dirname, 'ruffle') : DEV_RUFFLE;
const CJK_FONT = ['/System/Library/Fonts/Supplemental/Arial Unicode.ttf', '/Library/Fonts/Arial Unicode.ttf'].find((f) => fs.existsSync(f));

// 只允许访问腾讯相关域名；最后一项是游戏的角色形象素材
const ALLOWED = ['qq.com', 'gtimg.cn', 'gtimg.com', 'idqqimg.com', 'qlogo.cn', 'qpic.cn', 'cdn-go.cn',
  'roco-40019.sh.gfp.tencent-cloud.com'];
const under = (host, root) => host === root || host.endsWith('.' + root);
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
const isGame = (u) => under(hostOf(u), '17roco.qq.com');
const isAllowed = (u) => ALLOWED.some((r) => under(hostOf(u), r));

app.commandLine.appendSwitch('disk-cache-size', String(1024 * 1024 * 1024)); // 素材缓存上限 1 GB
app.commandLine.appendSwitch('disable-http2'); // HTTP/2 把下载挤进一条连接，线路延迟高时很慢
protocol.registerSchemesAsPrivileged([
  { scheme: 'ruffle', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const userFile = (n) => path.join(app.getPath('userData'), n);
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };

// 日志每次启动重写，只另存上一次的；去掉网址参数和凭据类字段，不记录 QQ 登录页和通信内容
const clean = (s) => String(s)
  .replace(/((?:https?:)?\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1?…')
  .replace(/\b(\w*(?:skey|uin|token|key|ticket|openid|sig|code))(["']?\s*[=:]\s*["']?)[^\s&"',;]+/gi, '$1$2***');
let logFile;
function log(kind, msg) {
  if (!logFile) return;
  fs.appendFile(logFile, `${new Date().toTimeString().slice(0, 8)} [${kind}] ${clean(msg)}\n`, () => {});
}

let win;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(start);
}
app.on('window-all-closed', () => app.quit());

async function start() {
  fs.mkdirSync(app.getPath('logs'), { recursive: true });
  logFile = path.join(app.getPath('logs'), 'main.log');
  if (fs.existsSync(logFile)) fs.renameSync(logFile, logFile.replace('main.log', 'main.old.log')); // 保留上一次的，重开后仍能排查
  fs.writeFileSync(logFile, '');

  const settings = { muted: false, onTop: false, scale: 1, bounds: null, ...readJson(userFile('settings.json'), {}) };
  if (!LEVELS.includes(settings.scale)) settings.scale = 1;
  const save = () => fs.writeFileSync(userFile('settings.json'), JSON.stringify(settings));

  const proxy = await startProxy({ log, originOk: (o) => o.startsWith('https://') && isGame(o) });
  const inGame = () => proxy.isOpen(/^zone\d+\./);
  setupSession(proxy, settings);

  const area = screen.getPrimaryDisplay().workArea;
  const fits = settings.bounds && screen.getAllDisplays().some(({ workArea: a }) => {
    const b = settings.bounds;
    return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y && b.y < a.y + a.height - 100;
  });
  const k = Math.min(1.5, (area.width * 0.9) / GAME.width, (area.height * 0.9) / GAME.height);
  win = new BrowserWindow({
    useContentSize: true, width: Math.round(GAME.width * k), height: Math.round(GAME.height * k),
    title: '洛克王国（非官方客户端）', backgroundColor: '#000000', alwaysOnTop: settings.onTop,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegrationInSubFrames: true, // 让 preload 也在 iframe 中运行（页面仍拿不到 Node）
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, // 切到后台时游戏连接不断
    },
  });
  if (fits) win.setBounds(settings.bounds);
  win.setMinimumSize(480, 308);
  win.setAspectRatio(GAME.width / GAME.height);
  const wc = win.webContents;
  wc.setAudioMuted(settings.muted);

  // 只显示游戏框，并随窗口等比缩放。渲染分辨率不随之增加，所以放大不会拖慢帧率
  const fit = () => {
    const [w, h] = win.getContentSize();
    wc.setZoomFactor(Math.max(0.25, Math.min(w / GAME.width, h / GAME.height)));
  };
  win.on('resize', fit);
  wc.on('dom-ready', () => {
    if (!isGame(wc.getURL())) return;
    fit();
    wc.insertCSS(`html,body{background:#000!important;overflow:hidden!important}
      body *{visibility:hidden!important}
      #mainiframe{visibility:visible!important;position:fixed!important;left:50%!important;top:50%!important;margin:-${GAME.height / 2}px 0 0 -${GAME.width / 2}px!important;z-index:2147483647!important}`);
  });
  wc.once('dom-ready', () => prefetch(wc.mainFrame));
  win.on('page-title-updated', (e) => e.preventDefault());

  const confirm = (message, ok) => dialog.showMessageBoxSync(win, { type: 'question', message, buttons: [ok, '取消'], defaultId: 1, cancelId: 1 }) === 0;
  let quitting = false;
  const load = () => { wc.loadURL(START_URL).catch(() => {}); }; // 失败由 did-fail-load 处理
  wc.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3 || quitting) return; // -3 是主动中断，例如重新加载
    log('load', desc);
    setImmediate(() => {
      if (!quitting && dialog.showMessageBoxSync(win, { type: 'warning', message: '连不上洛克王国官网', detail: `请检查网络后重试。（${desc || code}）`, buttons: ['重试', '取消'], cancelId: 1 }) === 0) load();
    });
  });
  const reload = () => { if (!inGame() || confirm('重新加载会退出当前游戏，确定吗？', '重新加载')) load(); };

  win.on('close', (e) => {
    if (inGame() && !confirm('正在游戏中，确定要退出吗？', '退出')) { e.preventDefault(); return; }
    quitting = true;
    if (!win.isFullScreen()) settings.bounds = win.getBounds();
    save();
  });
  wc.on('render-process-gone', (_e, d) => {
    log('crash', JSON.stringify(d));
    if (d.reason === 'clean-exit') return;
    if (dialog.showMessageBoxSync(win, { type: 'error', message: '游戏画面意外停止了', detail: '重新加载后需要再次进入游戏。', buttons: ['重新加载', '退出'] }) === 0) load(); else app.exit(0);
  });

  // 游戏里的外部链接（活动、充值等）经确认后用默认浏览器打开
  wc.setWindowOpenHandler(({ url }) => {
    log('popup', url);
    if (url.startsWith('https://') && isAllowed(url)) {
      setImmediate(() => { if (confirm(`在浏览器中打开 ${hostOf(url)}？`, '打开')) shell.openExternal(url); });
    }
    return { action: 'deny' };
  });
  // 主窗口只停留在官方页面
  wc.on('will-navigate', (e) => { if (!isAllowed(e.url)) e.preventDefault(); });

  // Ruffle 报告缺少转发时登记该地址，重新加载后生效
  const hosts = readJson(userFile('sockets.json'), []);
  wc.on('console-message', (e) => {
    if (e.sourceId && !isGame(e.sourceId)) return;
    if (e.level === 'error' || /ERROR/.test(e.message)) log('console', e.message.slice(0, 400));
    if (e.message.startsWith('素材下载中断')) hint('网络不稳定，正在重新下载素材…', 5000);
    if (e.message.startsWith('素材下载失败')) hint('有素材没下载成功。如果画面不动，请按 ⌘R 重新加载', 10000);
    const m = !e.sourceId && /Missing WebSocket proxy for host (\S+), port (\d+)/.exec(e.message);
    if (!m || !proxy.add(m[1], m[2])) return;
    hosts.push([m[1], Number(m[2])]);
    fs.writeFileSync(userFile('sockets.json'), JSON.stringify(hosts));
    log('socket', `已登记 ${m[1]}:${m[2]}，重新加载后生效`);
  });

  // 在画面上方短暂显示一行提示
  const hint = (text, ms) => wc.mainFrame.executeJavaScript(`(() => {
    let e = document.getElementById('__roco_hint');
    if (!e) { e = document.createElement('div'); e.id = '__roco_hint'; document.body.appendChild(e); }
    e.style.cssText = 'visibility:visible!important;position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:8px 18px;border-radius:18px;background:rgba(0,0,0,.75);color:#fff;font:15px -apple-system,sans-serif;pointer-events:none';
    e.textContent = ${JSON.stringify(text)};
    clearTimeout(window.__rocoHint);
    window.__rocoHint = setTimeout(() => e.remove(), ${ms});
  })();0`).catch(() => {});
  const METER = 'new Promise((r) => { let n = 0; const s = performance.now(); (function f() { requestAnimationFrame(() => { n++; const t = performance.now() - s; t < 2000 ? f() : r(Math.round(n * 1000 / t)); }); })(); })';
  let change = 0;
  const setScale = async (v) => {
    settings.scale = v; save();
    Menu.getApplicationMenu().getMenuItemById(`scale-${v}`).checked = true;
    const id = ++change;
    const label = `清晰度 ${v * 100}%`;
    hint(`${label}，正在测帧率…`, 6000);
    const frames = wc.mainFrame.framesInSubtree.filter((f) => isGame(f.url));
    await Promise.all(frames.map((f) => f.executeJavaScript(`window.__rocoScale=${v};window.dispatchEvent(new Event('resize'));0`).catch(() => {})));
    await new Promise((r) => setTimeout(r, 500)); // 等画面按新分辨率稳定下来再测
    const fps = id === change && await wc.mainFrame.executeJavaScript(METER).catch(() => 0);
    if (fps && id === change) hint(`${label}，约 ${fps} 帧${fps < 24 && v > LEVELS[0] ? '，偏卡，建议调低一档' : ''}`, 3000);
  };
  const stepScale = (d) => {
    const v = LEVELS[LEVELS.indexOf(settings.scale) + d];
    if (v) setScale(v); else hint(`清晰度已是最${d > 0 ? '高' : '低'}（${settings.scale * 100}%）`, 2000);
  };
  const logout = async () => {
    if (!confirm('清除本机保存的 QQ 登录状态？下次需要重新登录。', '清除')) return;
    await session.defaultSession.clearStorageData();
    load();
  };
  app.setAboutPanelOptions({ applicationName: app.name, applicationVersion: app.getVersion(), version: '', copyright: '非官方开源客户端，与腾讯公司无关。\n游戏内容及商标归其权利人所有。' });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [
      { label: '关于', role: 'about' }, { type: 'separator' },
      { label: '隐藏窗口', role: 'hide' }, { label: '隐藏其他', role: 'hideOthers' }, { type: 'separator' },
      { label: '退出', role: 'quit' }] },
    { label: '游戏', submenu: [
      { label: '重新加载', accelerator: 'Cmd+R', click: reload },
      { label: '静音', type: 'checkbox', accelerator: 'Cmd+Shift+M', checked: settings.muted, click: (i) => { settings.muted = i.checked; wc.setAudioMuted(i.checked); save(); } },
      { type: 'separator' },
      { label: '清除登录状态…', click: logout },
      { label: '打开日志', click: () => shell.showItemInFolder(logFile) }] },
    { label: '编辑', submenu: [
      { label: '剪切', role: 'cut' }, { label: '拷贝', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' }] },
    { label: '显示', submenu: [
      { label: '全屏', role: 'togglefullscreen' },
      { label: '原始大小', accelerator: 'Cmd+0', click: () => { if (!win.isFullScreen()) win.setContentSize(GAME.width, GAME.height); } },
      { label: '窗口置顶', type: 'checkbox', checked: settings.onTop, click: (i) => { settings.onTop = i.checked; win.setAlwaysOnTop(i.checked); save(); } },
      { type: 'separator' },
      { label: '清晰度', submenu: LEVELS.map((v) => ({
        id: `scale-${v}`, type: 'radio', checked: settings.scale === v, click: () => setScale(v),
        label: `${v * 100}%${{ 0.75: '（最流畅）', 1: '（推荐）', 2: '（最清晰，容易卡）' }[v] || ''}`,
      })) },
      { label: '提高清晰度', accelerator: 'Cmd+=', click: () => stepScale(1) },
      { label: '降低清晰度', accelerator: 'Cmd+-', click: () => stepScale(-1) }] },
  ]));

  load();
}

let prefetch = () => {};

function setupSession(proxy, settings) {
  const ses = session.defaultSession;
  // Ruffle 只认加载前登记的地址：目录服务器来自 Global.xml，各区地址规则来自游戏登录模块
  proxy.add('dir.17roco.qq.com', 443);
  for (let i = 0; i <= 20; i++) proxy.add(`zone${i}.17roco.qq.com`, 443);
  readJson(userFile('sockets.json'), []).forEach(([h, p]) => proxy.add(h, p));

  // 默认拒绝所有权限，只放行游戏页面连接本机转发
  const permOk = (name, u) => /local-network|loopback/.test(name) && isGame(u);
  ses.setPermissionRequestHandler((_w, name, cb, d) => cb(permOk(name, d.requestingUrl || '')));
  ses.setPermissionCheckHandler((_w, name, origin) => permOk(name, origin));
  ses.on('will-download', (e) => e.preventDefault());

  const cors = { 'access-control-allow-origin': '*' };
  ses.protocol.handle('ruffle', (req) => {
    const name = path.basename(new URL(req.url).pathname);
    if (name === 'cjk.ttf' && CJK_FONT) return new Response(fs.readFileSync(CJK_FONT), { headers: { 'content-type': 'font/ttf', ...cors } });
    const file = path.join(RUFFLE_DIR, name);
    if (!/\.(js|wasm)$/.test(name) || !fs.existsSync(file)) return new Response('', { status: 404 });
    return new Response(fs.readFileSync(file), { headers: { 'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', ...cors } });
  });

  const src = fs.readFileSync(path.join(RUFFLE_DIR, 'ruffle.js'), 'utf8');
  ipcMain.on('ruffle-source', (e) => {
    e.returnValue = e.senderFrame && isGame(e.senderFrame.url) ? { src, socketProxy: proxy.list(), cjk: !!CJK_FONT, scale: settings.scale } : null;
  });

  ses.webRequest.onBeforeRequest((d, cb) => {
    const ok = /^(ruffle|data|blob|devtools|about):/.test(d.url) || d.url.startsWith(`ws://127.0.0.1:${proxy.port}/`) || isAllowed(d.url);
    if (!ok) log('blocked', d.url);
    cb({ cancel: !ok });
  });

  // Flash 靠 crossdomain.xml 跨子域取资源；浏览器靠 CORS，这里只为游戏域名补上
  ses.webRequest.onHeadersReceived({ urls: ['*://*.17roco.qq.com/*', 'https://roco-40019.sh.gfp.tencent-cloud.com/*'] }, (d, cb) => {
    const h = { ...d.responseHeaders };
    const from = d.frame ? d.frame.url : d.referrer;
    if (d.resourceType === 'xhr' && isGame(from)) {
      for (const k of Object.keys(h)) if (/^access-control-allow-/i.test(k)) delete h[k];
      h['Access-Control-Allow-Origin'] = [new URL(from).origin];
      h['Access-Control-Allow-Credentials'] = ['true'];
    }
    // 官网各子域靠 document.domain 互通，新版 Chromium 默认禁用，用标准响应头恢复
    if (/Frame$/.test(d.resourceType)) h['Origin-Agent-Cluster'] = ['?0'];
    cb({ responseHeaders: h });
  });
  ses.webRequest.onCompleted((d) => { if (d.statusCode >= 400) log('http', `${d.statusCode} ${d.url}`); });
  ses.webRequest.onErrorOccurred((d) => { if (!/BLOCKED_BY_CLIENT|ABORTED/.test(d.error)) log('neterr', `${d.error} ${d.url}`); });

  // 记住游戏用过的素材地址，下次启动时并行预下载（游戏自己是逐个下载的）
  const STATIC = /^https:\/\/res\.17roco\.qq\.com\/[^?]+\?fileVersion=(20\d{10}(_\d+)?|Ava\d+)$/;
  const assets = new Map(); // 不含参数的地址 -> 完整地址，版本更新时自动替换
  for (const f of [path.join(__dirname, 'assets-seed.json'), userFile('assets.json')]) { // 内置清单打底，本机记录覆盖
    for (const u of readJson(f, [])) if (STATIC.test(u)) assets.set(u.split('?')[0], u);
  }
  let timer;
  ses.webRequest.onSendHeaders({ urls: ['https://res.17roco.qq.com/*'] }, (d) => {
    const key = d.url.split('?')[0];
    if (d.resourceType !== 'xhr' || !STATIC.test(d.url) || assets.get(key) === d.url) return;
    assets.set(key, d.url);
    clearTimeout(timer);
    timer = setTimeout(() => fs.writeFile(userFile('assets.json'), JSON.stringify([...assets.values()]), () => {}), 2000);
  });
  prefetch = (frame) => {
    frame.executeJavaScript(`(async(list)=>{const t=performance.now();let i=0,ok=0,done=0;const tip=setInterval(()=>{if(performance.now()-t<4000||!document.body)return;let e=document.getElementById('__roco_pre');if(!e){e=document.createElement('div');e.id='__roco_pre';document.body.appendChild(e);e.style.cssText='visibility:visible!important;position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:4px 12px;border-radius:12px;background:rgba(0,0,0,.7);color:#fff;font:12px -apple-system,sans-serif;pointer-events:none'}e.textContent='正在下载游戏素材 '+done+'/'+list.length+'，下完再进游戏会更顺畅'},1000);const one=async()=>{while(i<list.length){try{const r=await fetch(list[i++],{credentials:'include',priority:'low'});if(r.ok){await r.arrayBuffer();ok++}}catch(e){}done++}};await Promise.all(Array.from({length:5},one));clearInterval(tip);document.getElementById('__roco_pre')?.remove();return ok+'/'+list.length+' 个，用时 '+((performance.now()-t)/1000).toFixed(1)+'s'})(${JSON.stringify([...assets.values()])})`)
      .then((v) => log('prefetch', v)).catch((e) => log('prefetch', e.message));
  };
}
