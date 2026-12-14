/*
 * migu.js — 咪咕音源：搜索 / 加密流取流 / 歌词
 * 对应安卓 Migu.java。依赖 net.js。
 */
(function (global) {
  'use strict';
  var Net = global.Net || (typeof require !== 'undefined' ? require('../net.js') : null);

  var KEY_STR = 'Jk8qzuePiJ1qE3mDYhLQ3T73DtDoAhLP';
  var KEY = [];
  for (var k = 0; k < KEY_STR.length; k++) KEY.push(KEY_STR.charCodeAt(k));

  function searchH() {
    return {
      'Accept': 'application/json, text/plain, */*',
      'Origin': 'https://h5.nf.migu.cn',
      'Referer': 'https://h5.nf.migu.cn/',
      'ua': 'Android_migu',
      'version': '6.8.8',
      'channel': '014021I',
      'subchannel': '014021I'
    };
  }
  function parseH() {
    var h = searchH();
    h['Content-Type'] = 'application/json;charset=UTF-8';
    h['birth'] = 'h5page';
    h['signature'] = '1';
    return h;
  }

  function clean(s) {
    if (s == null) return '';
    return String(s).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  }

  function img(s) {
    try {
      if (s.imgItems && s.imgItems.length > 0) {
        var last = s.imgItems[s.imgItems.length - 1];
        if (last && last.img) {
          return last.img.indexOf('http') === 0 ? last.img : 'https://d.musicapp.migu.cn' + last.img;
        }
      }
    } catch (e) {}
    var keys = ['img3', 'img2', 'img1'];
    for (var i = 0; i < keys.length; i++) {
      var u = s[keys[i]] || '';
      if (u) return u.indexOf('http') === 0 ? u : 'https://d.musicapp.migu.cn' + u;
    }
    return '';
  }

  /** 解密咪咕响应（ArrayBuffer → JSON 字符串） */
  function decode(raw) {
    try {
      var b = new Uint8Array(raw);
      if (b.length > 4 && b[0] === 0xAB && b[1] === 0xCD && b[2] === 0x01) {
        var seed = b[3];
        var plain = new Uint8Array(b.length - 4);
        for (var i = 0; i < plain.length; i++) {
          plain[i] = (b[i + 4] + seed - (KEY[i % KEY.length] & 0xff)) & 0xff;
        }
        return new TextDecoder('utf-8').decode(plain);
      }
      return new TextDecoder('utf-8').decode(b);
    } catch (e) { return null; }
  }

  /** 搜索：hash = migu|contentId|copyrightId */
  async function search(kw) {
    var out = [];
    try {
      var switchJson = '{"song":1,"album":0,"singer":0,"tagSong":1,"mvSong":0,"bestShow":1}';
      var u = 'https://c.musicapp.migu.cn/v1.0/content/search_all.do?text=' + Net.enc(kw)
        + '&pageNo=1&pageSize=20&isCopyright=1&sort=1&searchSwitch=' + Net.enc(switchJson);
      var body = await Net.get(u, searchH());
      if (body == null) return out;
      var root = JSON.parse(body);
      var data = root.songResultData;
      if (!data || !data.result) return out;
      var rows = data.result;

      var core = kw.trim().split(/\s+/)[0];
      var exact = [], contain = [], other = [];
      rows.forEach(function (r) {
        if (!r) return;
        var nm = String(r.name || r.songName || '').trim();
        if (nm.toLowerCase() === core.toLowerCase()) exact.push(r);
        else if (nm.indexOf(core) >= 0) contain.push(r);
        else other.push(r);
      });
      rows = exact.concat(contain, other);

      rows.forEach(function (s) {
        var cid = s.contentId || '', coid = s.copyrightId || '';
        if (!cid || !coid) return;
        var singers = s.singers || s.singerList;
        var ar = '';
        if (singers && singers.length) {
          ar = singers.map(function (x) { return x ? x.name : ''; }).filter(Boolean).join(' / ');
        }
        out.push({
          hash: 'migu|' + cid + '|' + coid,
          hq: '',
          title: clean(s.name || s.songName || '未知曲目'),
          artist: clean(ar),
          album: clean(s.album || ''),
          duration: s.duration || 0,
          cover: img(s),
          vip: false,
          playable: true,
          uri: '',
          source: 'migu'
        });
      });
    } catch (e) {}
    return out;
  }

  async function one(cid, coid, flag, rt) {
    try {
      var u = 'https://c.musicapp.migu.cn/strategy/listen-url/h5/v2.4?contentId=' + cid
        + '&copyrightId=' + coid + '&resourceType=' + rt + '&netType=01&toneFlag=' + flag
        + '&scene=&lowerQualityContentId=' + cid;
      var raw = await Net.bytes(u, parseH());
      if (raw == null) return '';
      var json = decode(raw);
      if (json == null) return '';
      var j = JSON.parse(json);
      var d = j.data;
      if (!d) return '';
      return (d.url || '').replace('MP3_128_16_Stero', 'MP3_320_16_Stero');
    } catch (e) { return ''; }
  }

  /** 取流：PQ → HQ → SQ；失败返回 "" */
  async function resolve(cid, coid) {
    var fmts = [['PQ', '2'], ['HQ', '2'], ['SQ', 'E']];
    for (var i = 0; i < fmts.length; i++) {
      var url = await one(cid, coid, fmts[i][0], fmts[i][1]);
      if (url && url.indexOf('http') === 0) return url;
    }
    return '';
  }

  /** 歌词：LRC 文本，失败返回 "" */
  async function lyric(cid, coid) {
    try {
      var u = 'https://app.c.nf.migu.cn/MIGUM3.0/strategy/pc/listen/v1.0?scene=&netType=01'
        + '&resourceType=2&copyrightId=' + coid + '&contentId=' + cid + '&toneFlag=PQ';
      var body = await Net.get(u, parseH());
      if (body == null) return '';
      var j = JSON.parse(body);
      var d = j.data;
      if (!d) return '';
      var lrcUrl = d.lrcUrl || '';
      if (!lrcUrl) return '';
      var h = { 'Referer': 'https://y.migu.cn/' };
      var lrc = await Net.get(lrcUrl, h);
      return lrc == null ? '' : lrc;
    } catch (e) { return ''; }
  }

  var Migu = { search: search, resolve: resolve, lyric: lyric };
  if (typeof module !== 'undefined' && module.exports) module.exports = Migu;
  else global.Migu = Migu;
})(typeof window !== 'undefined' ? window : globalThis);
