/*
 * qq.js — QQ 音乐兜底：songmid 查找 / 取流 / 歌词
 * 对应安卓 QQ.java。依赖 net.js。
 */
(function (global) {
  'use strict';
  var Net = global.Net || (typeof require !== 'undefined' ? require('../net.js') : null);

  var SEARCH_H = { 'Referer': 'https://y.qq.com/', 'Accept': 'application/json, text/plain, */*' };

  function norm(s) {
    if (s == null) return '';
    s = String(s).toLowerCase();
    s = s.replace(/[\(（\[【].*?[\)）\]】]/g, '');
    s = s.replace(/\s+/g, '');
    s = s.replace(/[·•\—_/、,，.。'"!！?？]/g, '');
    return s.trim();
  }
  function mainArtist(a) {
    if (a == null) return '';
    var p = String(a).split(/[/&、,，]/);
    return norm(p.length > 0 ? p[0] : a);
  }

  async function smartbox(kw, title) {
    try {
      var u = 'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=' + Net.enc(kw)
        + '&format=json&inCharset=utf-8&outCharset=utf-8';
      var body = await Net.get(u, SEARCH_H);
      if (body == null) return '';
      var root = JSON.parse(body);
      var song = root.data && root.data.song;
      if (!song || !song.itemlist) return '';
      var nt = norm(title);
      for (var i = 0; i < song.itemlist.length; i++) {
        var it = song.itemlist[i];
        var mid = it.mid || '';
        var nm = norm(it.name || '');
        if (!mid || !nm) continue;
        if (nm.indexOf(nt) >= 0 || nt.indexOf(nm) >= 0) return mid;
      }
    } catch (e) {}
    return '';
  }

  async function searchMid(title, artist) {
    try {
      var u = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&p=1&n=10&w='
        + Net.enc((title + ' ' + artist).trim()) + '&cr=1&new_json=1';
      var body = await Net.get(u, SEARCH_H);
      if (body == null) return '';
      var root = JSON.parse(body);
      var song = root.data && root.data.song;
      if (!song || !song.list) return '';

      var nt = norm(title), na = mainArtist(artist);
      for (var i = 0; i < song.list.length; i++) {
        var s = song.list[i];
        var mid = s.mid || s.songmid || '';
        if (!mid) continue;
        var t = s.title || s.songname || '';
        if (!t && s.file) t = s.file.media_mid || '';
        var singers = '';
        if (s.singer && s.singer.length) {
          singers = s.singer.map(function (x) { return x ? x.name : ''; }).join(' / ');
        }
        var ct = norm(t), ca = mainArtist(singers);
        if (!nt || !ct) continue;
        if (ct.indexOf(nt) < 0 && nt.indexOf(ct) < 0) continue;
        if (na && ca.indexOf(na) < 0 && na.indexOf(ca) < 0) continue;
        return mid;
      }
    } catch (e) {}
    return '';
  }

  /** 找 songmid：smartbox 优先，完整搜索兜底 */
  async function findMid(title, artist) {
    var m = await smartbox(title + ' ' + artist, title);
    if (m) return m;
    return await searchMid(title, artist);
  }

  /** 取流：q=8 → 4 → 6 逐个试；失败返回 "" */
  async function resolve(mid) {
    if (!mid) return '';
    var qs = [8, 4, 6];
    for (var i = 0; i < qs.length; i++) {
      try {
        var body = await Net.get('https://api.vkeys.cn/music/tencent/song/link?mid=' + mid + '&quality=' + qs[i], null);
        if (body == null) continue;
        var j = JSON.parse(body);
        var d = j.data;
        if (!d) continue;
        var url = d.url || '';
        if (url.indexOf('http') === 0) return url;
      } catch (e) {}
    }
    return '';
  }

  function unescape(s) {
    if (s == null) return '';
    return s.replace(/&#10;/g, '\n').replace(/&#13;/g, '\r')
      .replace(/&apos;/g, "'").replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }

  /** 歌词：vkeys 先，官方兜底；失败返回 "" */
  async function lyric(mid) {
    if (!mid) return '';
    try {
      var body = await Net.get('https://api.vkeys.cn/v2/music/tencent/lyric?mid=' + mid, null);
      if (body != null) {
        var j = JSON.parse(body);
        var d = j.data;
        if (d) {
          var lrc = d.lrc || d.lyric || '';
          if (lrc && lrc.trim()) return lrc;
        }
      }
    } catch (e) {}

    try {
      var h = { 'Referer': 'https://y.qq.com/portal/player.html' };
      var u = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg'
        + '?songmid=' + mid + '&format=json&nobase64=1&g_tk=5381&loginUin=0&hostUin=0&inCharset=utf8&outCharset=utf-8';
      body = await Net.get(u, h);
      if (body == null) return '';
      var a = body.indexOf('{'), b = body.lastIndexOf('}');
      if (a < 0 || b <= a) return '';
      j = JSON.parse(body.substring(a, b + 1));
      var lrc = j.lyric || '';
      if (!lrc || !lrc.trim()) return '';
      return unescape(lrc);
    } catch (e) {}
    return '';
  }

  var QQ = { findMid: findMid, resolve: resolve, lyric: lyric };
  if (typeof module !== 'undefined' && module.exports) module.exports = QQ;
  else global.QQ = QQ;
})(typeof window !== 'undefined' ? window : globalThis);
