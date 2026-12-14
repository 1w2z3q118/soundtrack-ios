/*
 * dev-server.js — 网页版本地开发服务器（仅 Windows / 浏览器预览用，不进 iOS 包）
 *
 * 1) 托管 assets/ 静态文件
 * 2) 提供 /__proxy 反向代理，绕开音乐接口的 CORS
 * 3) 在 index.html 返回前注入适配脚本，把 Net 的 transport 指向代理
 *
 * 用法：node dev-server.js [port]   默认 8765
 * 依赖：仅 Node 内置模块，无需 npm install
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { URL } = require('url');

const ROOT = path.join(__dirname, 'assets');
const PORT = Number(process.argv[2] || 8765);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const INJECT = `<script>
/* 网页版开发代理适配：把 net.js 的传输层指向本地 /__proxy */
(function () {
  if (window.Capacitor || !window.Net || !window.Net.setTransport) return;

  function toArrayBuffer(base64) {
    var bin = atob(base64 || ''), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  function call(kind, url, headers, body) {
    return fetch('/__proxy?kind=' + encodeURIComponent(kind) + '&url=' + encodeURIComponent(url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ headers: headers || {}, body: body == null ? null : body })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !(j.status >= 200 && j.status < 300)) return null;
      return kind === 'bytes' ? toArrayBuffer(j.bodyBase64) : (j.text != null ? j.text : '');
    }).catch(function () { return null; });
  }

  window.Net.setTransport({
    get: function (url, headers) { return call('get', url, headers, null); },
    post: function (url, headers, body) { return call('post', url, headers, body); },
    bytes: function (url, headers) { return call('bytes', url, headers, null); }
  });
  console.log('[声轨网页版] 本地 CORS 代理已接入');
})();
</script>`;

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }

  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found: ' + rel); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    if (ext === '.html') {
      const html = buf.toString('utf8');
      res.end(html.includes('本地 CORS 代理已接入') ? html : html.replace('</body>', INJECT + '\n</body>'));
    } else {
      res.end(buf);
    }
  });
}

function proxyRequest(req, res, query) {
  let target, kind, payload = '';
  try {
    target = new URL(query.get('url'));
    kind = query.get('kind') || 'get';
    req.on('data', c => payload += c);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ status: 0, error: 'bad url' }));
  }

  req.on('end', () => {
    let opts = {}, body = null;
    try { opts = JSON.parse(payload || '{}'); } catch (e) {}
    const headers = Object.assign({}, opts.headers || {});
    // 让 Node 自己处理压缩，避免把 gzip 字节当文本
    headers['Accept-Encoding'] = 'identity';
    delete headers['host'];
    delete headers['content-length'];

    if (kind === 'post') {
      body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body || {});
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json; charset=utf-8';
      }
    } else if (kind === 'bytes') {
      headers['Accept-Encoding'] = 'identity';
    }

    const mod = target.protocol === 'https:' ? https : http;
    const method = kind === 'post' ? 'POST' : 'GET';

    function fire(url, redirects) {
      const up = mod.request(url, {
        method,
        headers,
        timeout: 20000,
        rejectUnauthorized: false
      }, upRes => {
        const code = upRes.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && upRes.headers.location && redirects < 5) {
          upRes.resume();
          return fire(new URL(upRes.headers.location, url).toString(), redirects + 1);
        }
        const chunks = [];
        upRes.on('data', c => chunks.push(c));
        upRes.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = upRes.headers['content-encoding'];
          try {
            if (enc === 'gzip') buf = zlib.gunzipSync(buf);
            else if (enc === 'deflate') buf = zlib.inflateSync(buf);
            else if (enc === 'br') buf = zlib.brotliDecompressSync(buf);
          } catch (e) {}

          const ct = String(upRes.headers['content-type'] || '');
          const isText = /json|text|javascript|xml|urlencoded/i.test(ct);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            status: code,
            contentType: ct,
            text: isText ? buf.toString('utf8') : null,
            bodyBase64: buf.toString('base64')
          }));
        });
      });
      up.on('timeout', () => up.destroy(new Error('upstream timeout')));
      up.on('error', err => {
        if (res.headersSent) return;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ status: 0, error: String(err.message || err) }));
      });
      if (body) up.write(body);
      up.end();
    }

    fire(target.toString(), 0);
  });
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  if (u.pathname === '/__proxy') return proxyRequest(req, res, u.searchParams);
  serveStatic(req, res, u.pathname);
}).listen(PORT, '127.0.0.1', () => {
  console.log('声轨网页版已启动: http://127.0.0.1:' + PORT);
  console.log('本地 CORS 代理: /__proxy  (仅监听 127.0.0.1)');
});
