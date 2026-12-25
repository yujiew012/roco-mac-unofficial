// 在游戏页面自身脚本之前运行（所有框架）。__ROCO_CONFIG__ 和 __RUFFLE_SOURCE__ 由 GameWebView.swift 填入
(() => {
  if (!/(^|\.)17roco\.qq\.com$/.test(location.hostname) || window.__roco) return;
  const cfg = __ROCO_CONFIG__;
  const post = (m) => { try { window.webkit.messageHandlers.roco.postMessage(m); } catch {} };
  const roco = window.__roco = { scale: cfg.scale, sockets: new Map(), memory: null, frames: 0 };

  for (const k of ['warn', 'error']) {
    const raw = console[k];
    console[k] = (...a) => { post({ op: 'log', text: k + ' ' + a.map(String).join(' ').replace(/%c|(background|color|font-style): [^;]*;?/g, '').slice(0, 400) }); raw.apply(console, a); };
  }
  window.addEventListener('error', (e) => post({ op: 'log', text: 'jserror ' + e.message }));

  // 渲染分辨率：游戏原始 960×560 的 scale 倍
  const dpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => Math.min(roco.scale, dpr.get.call(window)) });

  const b64 = (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = (s) => (Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

  // 跨子域请求交给原生代码下载（自带缓存和重试），避开浏览器的跨域限制；Ruffle 自身的文件也从应用里取
  const recent = []; // 最近取得的文件，用来判断内存是被谁撑大的
  const rawFetch = window.fetch;
  const native = (u) => u.protocol === 'https:' && u.host !== location.host && (/(^|\.)17roco\.qq\.com$/.test(u.host) || u.host === 'roco-40019.sh.gfp.tencent-cloud.com' || u.host === 'roco.invalid');
  window.fetch = async (input, init) => {
    const req = new Request(input, init);
    if (!native(new URL(req.url))) return rawFetch.call(window, req);
    const get = req.method === 'GET' || req.method === 'HEAD';
    const r = await window.webkit.messageHandlers.rocoFetch.postMessage({ url: req.url, method: req.method, type: req.headers.get('Content-Type') || '', body: get ? '' : b64(await req.arrayBuffer()) })
      .catch(() => { throw new TypeError('Failed to fetch'); });
    if (req.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    recent.push(req.url.split('?')[0].replace(/^https:\/\/[^/]+\//, '')); if (recent.length > 4) recent.shift();
    const res = new Response(unb64(r.data), { status: r.status, headers: { 'Content-Type': r.type, 'Content-Length': String(r.size) } });
    Object.defineProperty(res, 'url', { value: req.url }); // 游戏靠这个地址判断素材来源
    return res;
  };

  // 游戏的 Socket 连接：Ruffle 以为在连 WebSocket，实际由原生代码建立 TCP
  let next = 0;
  class NativeSocket extends EventTarget {
    constructor(target) {
      super();
      Object.assign(this, { id: `${location.pathname}#${++next}`, readyState: 0, binaryType: 'arraybuffer', bufferedAmount: 0, protocol: '', extensions: '', url: target, queue: Promise.resolve() });
      roco.sockets.set(this.id, this);
      post({ op: 'open', id: this.id, target });
    }
    send(d) { // Ruffle 发来的是 Blob，要异步读取；排队以保证顺序
      if (this.readyState !== 1) return;
      const bytes = d instanceof Blob ? d.arrayBuffer() : ArrayBuffer.isView(d) ? d.slice().buffer : d;
      this.queue = this.queue.then(() => bytes).then((b) => post({ op: 'send', id: this.id, data: b64(b) }));
    }
    close() { if (this.readyState < 2) { this.readyState = 2; this.queue.then(() => post({ op: 'close', id: this.id })); } }
    fire(e) { const f = this['on' + e.type]; if (f) f.call(this, e); this.dispatchEvent(e); }
  }
  roco.onSocket = (id, type, data) => {
    const s = roco.sockets.get(id);
    if (!s) return;
    if (type === 'open') { s.readyState = 1; s.fire(new Event('open')); }
    if (type === 'data') s.fire(new MessageEvent('message', { data: unb64(data).buffer }));
    if (type === 'close') { s.readyState = 3; roco.sockets.delete(id); s.fire(new CloseEvent('close', { code: 1000, wasClean: true })); }
  };
  const RawSocket = window.WebSocket;
  window.WebSocket = new Proxy(RawSocket, {
    construct: (T, [url, ...rest]) => String(url).startsWith(cfg.socketPrefix) ? new NativeSocket(String(url).slice(cfg.socketPrefix.length)) : new T(url, ...rest),
  });

  // 系统可能会中断网页的图形渲染，Ruffle 随后会崩溃；通知原生代码处理
  const rawContext = HTMLCanvasElement.prototype.getContext, watched = new WeakSet();
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const g = rawContext.call(this, type, ...rest);
    if (g && /^webgl/.test(type) && !watched.has(this)) {
      watched.add(this);
      const t0 = performance.now();
      this.addEventListener('webglcontextlost', () => { if (this.isConnected || roco.memory) post({ op: 'lost', after: (performance.now() - t0) / 1000 }); });
    }
    return g;
  };

  // 统计 Ruffle 占用的内存和帧率
  const inst = WebAssembly.instantiate, stream = WebAssembly.instantiateStreaming;
  const keep = (r) => { const m = (r.instance || r).exports; for (const k in m) if (m[k] instanceof WebAssembly.Memory) roco.memory = m[k]; return r; };
  WebAssembly.instantiate = (...a) => inst.apply(WebAssembly, a).then(keep);
  if (stream) WebAssembly.instantiateStreaming = (...a) => stream.apply(WebAssembly, a).then(keep);
  let seen = 0;
  setInterval(() => {
    const mb = roco.memory ? Math.round(roco.memory.buffer.byteLength / 1048576) : 0;
    if (mb - seen >= 10) { post({ op: 'log', text: `内存 +${mb - seen} → ${mb}MB，最近：${recent.join(' ')}` }); seen = mb; }
  }, 200);
  (function tick() { requestAnimationFrame(() => { roco.frames++; tick(); }); })();
  setInterval(() => { if (roco.memory) post({ op: 'stat', page: location.pathname, fps: roco.frames / 5, mb: Math.round(roco.memory.buffer.byteLength / 1048576) }); roco.frames = 0; }, 5000);

  // 主页面只显示游戏框
  if (window === top) document.addEventListener('DOMContentLoaded', () => {
    let m = document.querySelector('meta[name=viewport]') || document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'viewport' }));
    m.content = 'width=960, user-scalable=no';
    document.head.appendChild(document.createElement('style')).textContent = `html,body{background:#000!important;overflow:hidden!important}
      body *{visibility:hidden!important}
      #mainiframe{visibility:visible!important;position:fixed!important;left:50%!important;top:50%!important;margin:-280px 0 0 -480px!important;z-index:2147483647!important}`;
  });

  if (window === top) return; // 主页面只有官方的预加载器，应用已有预下载；不在这里运行 Ruffle 可省约 140 MB
  window.RufflePlayer = window.RufflePlayer || {};
  window.RufflePlayer.config = {
    publicPath: 'https://roco.invalid/', autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false, letterbox: 'on', logLevel: 'warn', quality: 'medium',
    ...(cfg.compat && { preferredRenderer: 'webgl' }),
    allowScriptAccess: true, socketProxy: cfg.socketProxy,
    credentialAllowList: ['https://17roco.qq.com', 'https://web2.17roco.qq.com', 'https://res.17roco.qq.com'],
    // Ruffle 自带字体不含中文，游戏里的宋体、黑体都用思源黑体代替
    fontSources: ['https://roco.invalid/NotoSansSC-Regular.otf'], defaultFonts: { sans: ['Noto Sans SC'], serif: ['Noto Sans SC'], typewriter: ['Noto Sans SC'] },
  };
  __RUFFLE_SOURCE__
})();
