/*
 * net.js — iOS 移植：HTTP 适配器 + MD5 + 编码
 * 对应安卓 Net.java。
 * 运行环境：浏览器 / WKWebView / Node。HTTP 传输可切换：
 *   默认 fetch；接入 Capacitor 后用 setTransport() 注入原生 Http 适配器绕开 CORS。
 */
(function (global) {
  'use strict';

  var UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

  // 传输层：默认 fetch；Capacitor 环境注入 {get,post,bytes}
  var transport = null;
  function setTransport(t) { transport = t; }

  function defaultHeaders(headers) {
    var h = { 'User-Agent': UA, 'Accept': '*/*' };
    if (headers) for (var k in headers) h[k] = headers[k];
    return h;
  }

  async function fetchText(url, headers, options) {
    var h = defaultHeaders(headers);
    var init = { method: options.method || 'GET', headers: h, redirect: 'follow' };
    if (options.body != null) {
      init.body = options.body;
      if (!h['content-type'] && !h['Content-Type']) h['content-type'] = 'application/json; charset=utf-8';
    }
    var resp = await fetch(url, init);
    if (!resp.ok) return null;
    return await resp.text();
  }

  async function fetchBytes(url, headers) {
    var resp = await fetch(url, { method: 'GET', headers: defaultHeaders(headers), redirect: 'follow' });
    if (!resp.ok) return null;
    return await resp.arrayBuffer();
  }

  async function get(url, headers) {
    try {
      if (transport && transport.get) return await transport.get(url, headers);
      return await fetchText(url, headers, { method: 'GET' });
    } catch (e) { return null; }
  }

  async function post(url, headers, body) {
    try {
      if (transport && transport.post) return await transport.post(url, headers, body);
      return await fetchText(url, headers, { method: 'POST', body: body });
    } catch (e) { return null; }
  }

  async function bytes(url, headers) {
    try {
      if (transport && transport.bytes) return await transport.bytes(url, headers);
      return await fetchBytes(url, headers);
    } catch (e) { return null; }
  }

  // 复刻 Java URLEncoder.encode(s, "UTF-8")：空格 -> +，百分号大写
  function enc(s) {
    if (s == null) return '';
    return encodeURIComponent(s)
      .replace(/%20/g, '+')
      .replace(/[!~'()]/g, function (ch) {
        return '%' + ch.charCodeAt(0).toString(16).toUpperCase();
      });
  }

  /* ---------------- 纯 JS MD5（十六进制小写） ---------------- */
  function md5(s) {
    var bytes = utf8(s);
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;

    function F(x, y, z) { return (x & y) | (~x & z); }
    function G(x, y, z) { return (x & z) | (y & ~z); }
    function H(x, y, z) { return x ^ y ^ z; }
    function I(x, y, z) { return y ^ (x | ~z); }
    function RL(n, c) { return (n << c) | (n >>> (32 - c)); }
    function FF(a, b, c, d, x, s, ac) { a = (a + F(b, c, d) + x + ac) | 0; a = RL(a, s) + b; return a; }
    function GG(a, b, c, d, x, s, ac) { a = (a + G(b, c, d) + x + ac) | 0; a = RL(a, s) + b; return a; }
    function HH(a, b, c, d, x, s, ac) { a = (a + H(b, c, d) + x + ac) | 0; a = RL(a, s) + b; return a; }
    function II(a, b, c, d, x, s, ac) { a = (a + I(b, c, d) + x + ac) | 0; a = RL(a, s) + b; return a; }

    var origLen = bytes.length;
    var bitLen = origLen * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    // 长度小端 64 位
    var low = (bitLen & 0xffffffff) >>> 0;
    var high = Math.floor(bitLen / 0x100000000) >>> 0;
    for (var i = 0; i < 4; i++) { bytes.push(low >>> (8 * i) & 0xff); }
    for (var j = 0; j < 4; j++) { bytes.push(high >>> (8 * j) & 0xff); }

    for (var off = 0; off < bytes.length; off += 64) {
      var x = [];
      for (var t = 0; t < 16; t++) {
        var o = off + t * 4;
        x[t] = (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
      }
      var A = a0, B = b0, C = c0, D = d0;
      A = FF(A, B, C, D, x[0], 7, 0xd76aa478);
      D = FF(D, A, B, C, x[1], 12, 0xe8c7b756);
      C = FF(C, D, A, B, x[2], 17, 0x242070db);
      B = FF(B, C, D, A, x[3], 22, 0xc1bdceee);
      A = FF(A, B, C, D, x[4], 7, 0xf57c0faf);
      D = FF(D, A, B, C, x[5], 12, 0x4787c62a);
      C = FF(C, D, A, B, x[6], 17, 0xa8304613);
      B = FF(B, C, D, A, x[7], 22, 0xfd469501);
      A = FF(A, B, C, D, x[8], 7, 0x698098d8);
      D = FF(D, A, B, C, x[9], 12, 0x8b44f7af);
      C = FF(C, D, A, B, x[10], 17, 0xffff5bb1);
      B = FF(B, C, D, A, x[11], 22, 0x895cd7be);
      A = FF(A, B, C, D, x[12], 7, 0x6b901122);
      D = FF(D, A, B, C, x[13], 12, 0xfd987193);
      C = FF(C, D, A, B, x[14], 17, 0xa679438e);
      B = FF(B, C, D, A, x[15], 22, 0x49b40821);

      A = GG(A, B, C, D, x[1], 5, 0xf61e2562);
      D = GG(D, A, B, C, x[6], 9, 0xc040b340);
      C = GG(C, D, A, B, x[11], 14, 0x265e5a51);
      B = GG(B, C, D, A, x[0], 20, 0xe9b6c7aa);
      A = GG(A, B, C, D, x[5], 5, 0xd62f105d);
      D = GG(D, A, B, C, x[10], 9, 0x02441453);
      C = GG(C, D, A, B, x[15], 14, 0xd8a1e681);
      B = GG(B, C, D, A, x[4], 20, 0xe7d3fbc8);
      A = GG(A, B, C, D, x[9], 5, 0x21e1cde6);
      D = GG(D, A, B, C, x[14], 9, 0xc33707d6);
      C = GG(C, D, A, B, x[3], 14, 0xf4d50d87);
      B = GG(B, C, D, A, x[8], 20, 0x455a14ed);
      A = GG(A, B, C, D, x[13], 5, 0xa9e3e905);
      D = GG(D, A, B, C, x[2], 9, 0xfcefa3f8);
      C = GG(C, D, A, B, x[7], 14, 0x676f02d9);
      B = GG(B, C, D, A, x[12], 20, 0x8d2a4c8a);

      A = HH(A, B, C, D, x[5], 4, 0xfffa3942);
      D = HH(D, A, B, C, x[8], 11, 0x8771f681);
      C = HH(C, D, A, B, x[11], 16, 0x6d9d6122);
      B = HH(B, C, D, A, x[14], 23, 0xfde5380c);
      A = HH(A, B, C, D, x[1], 4, 0xa4beea44);
      D = HH(D, A, B, C, x[4], 11, 0x4bdecfa9);
      C = HH(C, D, A, B, x[7], 16, 0xf6bb4b60);
      B = HH(B, C, D, A, x[10], 23, 0xbebfbc70);
      A = HH(A, B, C, D, x[13], 4, 0x289b7ec6);
      D = HH(D, A, B, C, x[0], 11, 0xeaa127fa);
      C = HH(C, D, A, B, x[3], 16, 0xd4ef3085);
      B = HH(B, C, D, A, x[6], 23, 0x04881d05);
      A = HH(A, B, C, D, x[9], 4, 0xd9d4d039);
      D = HH(D, A, B, C, x[12], 11, 0xe6db99e5);
      C = HH(C, D, A, B, x[15], 16, 0x1fa27cf8);
      B = HH(B, C, D, A, x[2], 23, 0xc4ac5665);

      A = II(A, B, C, D, x[0], 6, 0xf4292244);
      D = II(D, A, B, C, x[7], 10, 0x432aff97);
      C = II(C, D, A, B, x[14], 15, 0xab9423a7);
      B = II(B, C, D, A, x[5], 21, 0xfc93a039);
      A = II(A, B, C, D, x[12], 6, 0x655b59c3);
      D = II(D, A, B, C, x[3], 10, 0x8f0ccc92);
      C = II(C, D, A, B, x[10], 15, 0xffeff47d);
      B = II(B, C, D, A, x[1], 21, 0x85845dd1);
      A = II(A, B, C, D, x[8], 6, 0x6fa87e4f);
      D = II(D, A, B, C, x[15], 10, 0xfe2ce6e0);
      C = II(C, D, A, B, x[6], 15, 0xa3014314);
      B = II(B, C, D, A, x[13], 21, 0x4e0811a1);
      A = II(A, B, C, D, x[4], 6, 0xf7537e82);
      D = II(D, A, B, C, x[11], 10, 0xbd3af235);
      C = II(C, D, A, B, x[2], 15, 0x2ad7d2bb);
      B = II(B, C, D, A, x[9], 21, 0xeb86d391);

      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0;
      c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }

    function hex(n) {
      var s = '';
      for (var k = 0; k < 4; k++) {
        s += ((n >>> (8 * k)) & 0xff).toString(16).padStart(2, '0');
      }
      return s;
    }
    return hex(a0) + hex(b0) + hex(c0) + hex(d0);
  }

  function utf8(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) { out.push(c); }
      else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + ((c & 0x3ff) << 10) + (c2 & 0x3ff);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  var Net = { UA: UA, get: get, post: post, bytes: bytes, md5: md5, enc: enc, setTransport: setTransport };

  if (typeof module !== 'undefined' && module.exports) module.exports = Net;
  else global.Net = Net;
})(typeof window !== 'undefined' ? window : globalThis);
