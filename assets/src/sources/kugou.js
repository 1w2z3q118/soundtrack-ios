/*
 * kugou.js — 酷狗音源：搜索 / 取流 / LRC / KRC 逐字歌词
 * 对应安卓 Kugou.java。依赖 net.js。
 */
(function (global) {
  'use strict';
  var Net = global.Net || (typeof require !== 'undefined' ? require('../net.js') : null);

  var REF = 'https://www.kugou.com/';
  var H = { 'Referer': REF, 'Accept': 'application/json, text/plain, */*' };

  var CACHE_TS = {}, URLS = {};

  function purge() { CACHE_TS = {}; URLS = {}; }

  function clean(s) {
    if (s == null) return '';
    return String(s).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  }
  function img(s) {
    if (s == null) return '';
    s = String(s).replace('{size}', '240');
    if (s.indexOf('//') === 0) s = 'http:' + s;
    return s;
  }

  // Base64 → Uint8Array（浏览器 atob / Node Buffer）
  function b64Decode(content) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(content, 'base64'));
    var bin = atob(content);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  // zlib inflate：Node 用内置 zlib；浏览器侧接入 pako（见移植方案 §8）
  function inflate(buf) {
    if (typeof require !== 'undefined') {
      var zlib = require('zlib');
      return new Uint8Array(zlib.inflateSync(Buffer.from(buf)));
    }
    if (global.pako && global.pako.inflate) return global.pako.inflate(buf);
    throw new Error('no inflate backend');
  }

  function one(hash, br) {
    if (!hash) return Promise.resolve('');
    var key = Net.md5(hash + 'kgcloudv2');
    var u = 'http://trackercdn.kugou.com/i/v2/?key=' + key + '&hash=' + hash
      + '&br=' + br + '&appid=1005&pid=2&cmd=25&behavior=play';
    return Net.get(u, null).then(function (body) {
      if (body == null) return null;
      try {
        var j = JSON.parse(body);
        if ((j.status || 0) !== 1) return '';
        if (!j.url || !j.url.length) return '';
        return j.url[0];
      } catch (e) { return ''; }
    });
  }

  function resolveBest(hq, hash) {
    var key = (hq || '') + '|' + hash;
    var t = CACHE_TS[key];
    if (t && Date.now() - t < 20 * 60 * 1000 && URLS[key] != null) return Promise.resolve(URLS[key]);

    function put(v) { CACHE_TS[key] = Date.now(); URLS[key] = v; return v; }

    var chain = Promise.resolve('');
    if (hq) {
      chain = one(hq, 'hq').then(function (r) {
        if (r != null && r !== '') return put(r);
        return one(hash, 'hq').then(function (s) {
          if (s == null) return null;
          if (s !== '') return put(s);
          return put('');
        });
      });
    } else {
      chain = one(hash, 'hq').then(function (s) {
        if (s == null) return null;
        if (s !== '') return put(s);
        return put('');
      });
    }
    return chain;
  }

  /** 搜索：返回 [{hash,hq,title,artist,album,duration,cover,vip,playable,uri,source}] */
  async function search(kw) {
    var out = [];
    var u = 'https://songsearch.kugou.com/song_search_v2?keyword=' + Net.enc(kw)
      + '&page=1&pagesize=30&platform=WebFilter&userid=0&clientver=2000&filter=2';
    var body = await Net.get(u, H);
    if (body == null) return out;
    try {
      var root = JSON.parse(body);
      var data = root.data;
      if (!data || !data.lists) return out;
      var lists = data.lists;
      var n = Math.min(lists.length, 16);
      var base = [];
      for (var i = 0; i < n; i++) {
        var s = lists[i];
        var hash = s.FileHash || '';
        if (!hash) continue;
        base.push({
          hash: hash,
          hq: s.HQFileHash || '',
          title: clean(s.SongName || '未知曲目'),
          artist: clean(s.SingerName || '未知歌手'),
          album: clean(s.AlbumName || ''),
          duration: (s.Duration || 0) * 1000,
          cover: img(s.Image || ''),
          vip: (s.Privilege || 0) >= 10,
          playable: true,
          uri: '',
          source: 'kugou'
        });
      }
      var results = await Promise.all(base.map(function (o) { return resolveBest(o.hq, o.hash); }));
      var free = [], paid = [];
      base.forEach(function (o, idx) {
        var r = results[idx];
        if (r != null && r === '') { o.playable = false; paid.push(o); }
        else { if (r) o.uri = r; o.playable = true; free.push(o); }
      });
      return free.concat(paid);
    } catch (e) { return out; }
  }

  function fetchCandidate(hash) {
    return Net.get('https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=&duration=&hash=' + hash, H)
      .then(function (s) {
        if (s == null) return null;
        try {
          var j = JSON.parse(s);
          if (!j.candidates || !j.candidates.length) return null;
          return j.candidates[0];
        } catch (e) { return null; }
      });
  }

  /** LRC 歌词，失败返回空串 */
  async function lyric(hash) {
    if (!hash) return '';
    var c = await fetchCandidate(hash);
    if (!c) return '';
    var id = c.id || '', ak = c.accesskey || '';
    if (!id || !ak) return '';
    var d = await Net.get('https://lyrics.kugou.com/download?ver=1&client=pc&id=' + id
      + '&accesskey=' + ak + '&fmt=lrc&charset=utf8', H);
    if (d == null) return '';
    try {
      var dj = JSON.parse(d);
      var content = dj.content || '';
      if (!content) return '';
      var raw = b64Decode(content);
      var lrc = new TextDecoder('utf-8').decode(raw);
      if (lrc.charCodeAt(0) === 0xfeff) lrc = lrc.slice(1);
      return lrc;
    } catch (e) { return ''; }
  }

  var KRC_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

  /** KRC 逐字歌词：解密后明文（含 [start,dur]<off,len,0>字 标签），失败返回空串 */
  async function krc(hash) {
    if (!hash) return '';
    var c = await fetchCandidate(hash);
    if (!c) return '';
    var id = c.id || '', ak = c.accesskey || '';
    if (!id || !ak) return '';
    var d = await Net.get('https://lyrics.kugou.com/download?ver=1&client=pc&id=' + id
      + '&accesskey=' + ak + '&fmt=krc&charset=utf8', H);
    if (d == null) return '';
    try {
      var dj = JSON.parse(d);
      var content = dj.content || '';
      if (!content) return '';
      var raw = b64Decode(content);
      if (raw.length <= 4) return '';
      var body = new Uint8Array(raw.length - 4);
      for (var i = 0; i < body.length; i++) body[i] = raw[i + 4] ^ KRC_KEY[i % 16];
      var out = inflate(body);
      return new TextDecoder('utf-8').decode(out);
    } catch (e) { return ''; }
  }

  var Kugou = { search: search, resolveBest: resolveBest, lyric: lyric, krc: krc, purge: purge };
  if (typeof module !== 'undefined' && module.exports) module.exports = Kugou;
  else global.Kugou = Kugou;
})(typeof window !== 'undefined' ? window : globalThis);
