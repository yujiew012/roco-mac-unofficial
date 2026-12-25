// 在游戏页面自身脚本执行前注入 Ruffle
const { ipcRenderer, webFrame } = require('electron');

if (/(^|\.)17roco\.qq\.com$/.test(location.hostname)) {
  const got = ipcRenderer.sendSync('ruffle-source');
  if (got) {
    const { src, socketProxy, cjk, scale } = got;
    const config = {
      publicPath: 'ruffle://app/',
      autoplay: 'on',
      unmuteOverlay: 'hidden',
      splashScreen: false,
      letterbox: 'on',
      logLevel: 'warn',
      quality: 'medium', // high 会占满显卡，实测只有 8 帧
      ...(cjk && {
        fontSources: ['ruffle://app/cjk.ttf'],
        defaultFonts: { sans: ['Arial Unicode MS'], serif: ['Arial Unicode MS'], typewriter: ['Arial Unicode MS'] },
      }),
      allowScriptAccess: true,
      socketProxy,
      credentialAllowList: ['https://17roco.qq.com', 'https://web2.17roco.qq.com', 'https://res.17roco.qq.com'],
    };
    // 带版本号的素材内容不会变，直接用本地缓存，不必每天重新确认；配置文件不在此列
    // Ruffle 按 devicePixelRatio 决定渲染分辨率；window.__rocoScale 可在运行中调整
    webFrame.executeJavaScript(`(() => {
      const real = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
      window.__rocoScale = ${scale};
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => Math.min(window.__rocoScale || Infinity, real.get.call(window)) });
      const raw = window.fetch;
      const fixed = /^https:\\/\\/res\\.17roco\\.qq\\.com\\/[^?]+\\?fileVersion=(20\\d{10}(_\\d+)?|Ava\\d+)$/;
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      // 游戏逐个加载素材，一个卡住后面就全停了：15 秒没有新数据或网络出错就重新下载，最多 3 次
      window.fetch = async (input, init) => {
        const req = new Request(input, init);
        if (req.method !== 'GET' || !req.url.startsWith('https://res.17roco.qq.com/')) return raw.call(window, req); // 只重试静态素材
        const cache = fixed.test(req.url) ? 'force-cache' : req.cache;
        for (let n = 1; ; n++) {
          const ac = new AbortController();
          let timer;
          const alive = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(), 15000); };
          try {
            alive();
            const res = await raw.call(window, new Request(req, { cache, signal: AbortSignal.any([req.signal, ac.signal]) }));
            const body = res.clone().body; // 收完整个文件再交给游戏，中途断开也能重试
            if (body) for (const rd = body.getReader(); !(await rd.read()).done;) alive();
            return res;
          } catch (e) {
            if (req.signal.aborted) throw e;
            if (n === 3) { console.error('素材下载失败：' + req.url); throw e; }
            console.error('素材下载中断，重试 ' + n + '：' + req.url);
            await pause(500 * n);
          } finally { clearTimeout(timer); }
        }
      };
    })();0`);
    webFrame.executeJavaScript(
      `window.RufflePlayer=window.RufflePlayer||{};window.RufflePlayer.config=${JSON.stringify(config)};\n${src}\n;0`
    );
  }
}
