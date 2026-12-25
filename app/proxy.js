// 本地 WebSocket → TCP 转发，供 Ruffle 的 flash.net.Socket 使用
// 只监听 127.0.0.1，要求随机令牌和游戏页面来源，且只连已登记的地址。只记录字节数，不记录内容。
const http = require('http');
const net = require('net');
const dns = require('dns').promises;
const crypto = require('crypto');

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');
const publicOnly = (ip) => net.isIPv4(ip) && !blocked.check(ip, 'ipv4');

function frame(op, data) {
  const n = data.length;
  const h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  if (n >= 126 && n < 65536) { h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(n, 2); }
  if (n >= 65536) { h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, data]);
}

async function startProxy({ log, originOk, ipOk = publicOnly }) {
  const token = crypto.randomBytes(16).toString('hex');
  const targets = new Map(); // "host:port" -> {host, port}
  const open = new Set(); // 当前连接着的 "host:port"
  const server = http.createServer((_q, r) => { r.statusCode = 404; r.end(); });

  server.on('upgrade', async (req, ws) => {
    ws.on('error', () => {});
    const [, tk, key] = decodeURIComponent(req.url).split('/');
    const t = targets.get(key);
    const wsKey = req.headers['sec-websocket-key'];
    if (tk !== token || !t || !wsKey || !originOk(req.headers.origin || '')) { log('socket', `拒绝转发 ${key}`); return ws.destroy(); }
    let ip;
    try { ip = (await dns.lookup(t.host, { family: 4 })).address; } catch (e) { log('socket', `${key} 解析失败 ${e.code}`); return ws.destroy(); }
    if (!ipOk(ip)) { log('socket', `${key} 指向非公网地址，已拒绝`); return ws.destroy(); }

    const accept = crypto.createHash('sha1').update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    ws.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    ws.setNoDelay(true);

    let up = 0, down = 0, first = true;
    const t0 = Date.now();
    const tcp = net.connect(t.port, ip, () => log('socket', `${key} 已连接 ${Date.now() - t0}ms`));
    tcp.setNoDelay(true);
    open.add(key);
    tcp.setTimeout(10000, () => { if (tcp.connecting) { log('socket', `${key} 连接超时`); tcp.destroy(); } });
    tcp.on('data', (d) => {
      if (first) { first = false; log('socket', `${key} 收到首个响应 ${d.length} 字节`); }
      down += d.length;
      if (!ws.write(frame(2, d))) { tcp.pause(); ws.once('drain', () => tcp.resume()); }
    });
    tcp.on('error', (e) => log('socket', `${key} 错误 ${e.code}`));
    tcp.on('close', () => {
      open.delete(key);
      log('socket', `${key} 关闭，上行 ${up} 下行 ${down} 字节，时长 ${Math.round((Date.now() - t0) / 1000)}s`);
      if (!ws.destroyed) ws.end(frame(8, Buffer.from([3, 232])));
    });

    let buf = Buffer.alloc(0);
    ws.on('data', (c) => {
      buf = Buffer.concat([buf, c]);
      while (buf.length >= 2) {
        const op = buf[0] & 15; let n = buf[1] & 127, o = 2;
        if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); o = 4; }
        else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); o = 10; }
        if (!(buf[1] & 128) || n > 16 * 1024 * 1024) return ws.destroy();
        if (buf.length < o + 4 + n) return;
        const mask = buf.subarray(o, o + 4);
        const data = Buffer.from(buf.subarray(o + 4, o + 4 + n));
        for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
        buf = buf.subarray(o + 4 + n);
        if (op <= 2) { up += n; tcp.write(data); }
        else if (op === 8) { tcp.end(); return; }
        else if (op === 9) ws.write(frame(10, data));
      }
    });
    ws.on('close', () => tcp.destroy());
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    port, server,
    isOpen: (re) => [...open].some((k) => re.test(k)),
    add(host, p) {
      const key = `${host}:${p}`;
      if (targets.has(key)) return false;
      targets.set(key, { host, port: Number(p) });
      return true;
    },
    list: () => [...targets].map(([key, t]) => ({ ...t, proxyUrl: `ws://127.0.0.1:${port}/${token}/${encodeURIComponent(key)}` })),
  };
}
module.exports = { startProxy, publicOnly };
