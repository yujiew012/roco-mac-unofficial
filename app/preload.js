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
      window.fetch = (input, init) => {
        const req = new Request(input, init);
        return raw.call(window, req.method === 'GET' && fixed.test(req.url) ? new Request(req, { cache: 'force-cache' }) : req);
      };
    })();0`);
    webFrame.executeJavaScript(
      `window.RufflePlayer=window.RufflePlayer||{};window.RufflePlayer.config=${JSON.stringify(config)};\n${src}\n;0`
    );
  }
}
