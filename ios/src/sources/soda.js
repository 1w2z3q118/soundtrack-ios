/*
 * soda.js — 汽水音乐（抖音音乐）：匿名搜索 / 分享页取流 / 歌词 / 原唱匹配
 * 对应安卓 Soda.java。依赖 net.js。
 */
(function (global) {
  'use strict';
  var Net = global.Net || (typeof require !== 'undefined' ? require('../net.js') : null);

  var SDK_UA = 'LunaOpenSDK/1.0.10';
  var MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

  var COMMON =
    'aid=765213&app_id=765213&app_name=byte_autoservice_lite&version_code=100010'
    + '&version_name=1.0.10&channel=bydSong&sdk_aid=753999&caller_name=luna_open_sdk'
    + '&sdk_version_code=100000100&sdk_version_name=0.0.1&sdk_channel=Test'
    + '&vehicle_type=BYD&device_brand=BYD&device_type=BYD&device_platform=android'
    + '&resolution=1920x1080&os_version=13&ac=wifi';

  var deviceId = '';
  var token = 'clt.luna.is.number.one';
  var CACHE = {}, CACHE_TS = {};

  function did() {
    if (!deviceId) {
      deviceId = String(1000000000000000000 + Math.floor(Math.random() * 899999999999999999));
    }
    return deviceId;
  }

  function purge() { CACHE = {}; CACHE_TS = {}; }

  function params() {
    var d = did();
    return COMMON + '&device_id=' + d + '&did=' + d + '&iid=' + d + '&vehicle_id=qishui-' + d
      + '&_timestamp=' + Math.floor(Date.now() / 1000)
      + '&_nonce=' + Math.floor(Math.random() * 65535);
  }

  async function getToken() {
    var body = await Net.get('https://open.qishui.com/api/luna/v1/platform/client/token/get/?'
      + params() + '&trigger_type=cold_start', { 'User-Agent': SDK_UA });
    if (body != null) {
      try {
        var t = JSON.parse(body).client_token || '';
        if (t) token = t;
      } catch (e) {}
    }
    return token;
  }

  /** 搜索：返回 [{tid,title,artist,album,duration}] */
  async function search(kw) {
    var out = [];
    try {
      var sid = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'.replace(/x/g, function () { return Math.floor(Math.random() * 16).toString(16); });
      var bodyObj = {
        q: kw, cursor: '0', search_id: sid, from_search_id: sid,
        search_method: 'input', search_type: 'track', search_scene: 'normal',
        scene_name: 'search', ab_param: '', last_viewed_media: {}, common_params: {}
      };
      var h = {
        'User-Agent': SDK_UA,
        'access-token': await getToken(),
        'content-type': 'application/json'
      };
      var raw = await Net.post('https://open.douyin.com/api/luna/v1/platform/search/?' + params(), h, JSON.stringify(bodyObj));
      if (raw == null) return out;
      var root = JSON.parse(raw);
      var data = root.data;
      if (!data || !data.result_groups) return out;
      var groups = data.result_groups;
      var rows = null;
      for (var i = 0; i < groups.length; i++) {
        if (groups[i].id === 'tracks') { rows = groups[i].data; break; }
      }
      if (!rows && groups.length) rows = groups[0].data;
      if (!rows) return out;

      for (var r = 0; r < rows.length && r < 20; r++) {
        var ent = rows[r].entity;
        if (!ent) continue;
        var t = ent.track;
        if (!t) continue;
        var base = t.base_info;
        if (!base) continue;
        var id = base.id || '';
        if (!id) continue;
        var rel = t.related_info;
        var artistName = '';
        if (rel) {
          var al = rel.artist_links;
          if (Array.isArray(al)) {
            artistName = al.map(function (x) { return x ? x.name : ''; }).filter(Boolean).join(' / ');
          } else if (al) {
            artistName = al.name || '';
          }
        }
        var album = rel && rel.album_link ? rel.album_link.name || '' : '';
        out.push({
          tid: id,
          title: base.name || '未知曲目',
          artist: artistName,
          album: album,
          duration: Math.round(base.duration_ms || 0),
          cover: ''
        });
      }
    } catch (e) {}
    return out;
  }

  function lrc(ly) {
    if (!ly) return '';
    try {
      var ss = ly.sentences;
      if (!ss) return '';
      var sb = [];
      ss.forEach(function (s) {
        var type = s.type;
        if (type !== 0 && type !== 'lrc') return;
        var text = String(s.text || '').trim();
        if (!text) return;
        var ms = s.startMs || 0;
        var m = Math.floor(ms / 60000), sec = Math.floor(ms / 1000) % 60, cs = Math.floor(ms % 1000) / 10;
        sb.push('[' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec + '.' + (cs < 10 ? '0' : '') + cs + ']' + text);
      });
      return sb.join('\n');
    } catch (e) { return ''; }
  }

  /** 取流：返回 {tid,url,cover,level,duration,name,artist,full,lyrics}；失败 null */
  async function resolve(tid) {
    if (!tid) return null;
    var cached = CACHE[tid], cts = CACHE_TS[tid];
    if (cached && cts && Date.now() - cts < 30 * 60 * 1000) return cached;

    try {
      var html = await Net.get('https://music.douyin.com/qishui/share/track?track_id=' + tid, { 'User-Agent': MOBILE_UA });
      if (html == null) return null;
      var i = html.indexOf('audioWithLyricsOption');
      if (i < 0) return null;
      var s = html.indexOf('{', i);
      if (s < 0) return null;
      var depth = 0, end = -1, inStr = false;
      for (var p = s; p < html.length; p++) {
        var c = html.charAt(p);
        if (inStr) {
          if (c === '\\') p++;
          else if (c === '"') inStr = false;
          continue;
        }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) { end = p + 1; break; } }
      }
      if (end < 0) return null;
      var o = JSON.parse(html.substring(s, end));

      var url = o.url || '';
      var dur = o.duration || 0;
      var pe = o.previewEnd || 0;
      var full = !!url && dur > 0 && (pe <= 0 || pe >= dur - 1.5);

      var r = {
        tid: tid,
        url: url,
        cover: o.coverURL || '',
        level: o.group_playable_level || '',
        duration: Math.round(dur * 1000),
        name: o.trackName || '',
        artist: o.artistName || '',
        full: full,
        lyrics: lrc(o.lyrics || null)
      };
      CACHE[tid] = r; CACHE_TS[tid] = Date.now();
      return r;
    } catch (e) { return null; }
  }

  async function lyric(tid) {
    var r = await resolve(tid);
    return r == null ? '' : r.lyrics || '';
  }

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

  /** 在汽水里找同一首歌、同一歌手（原唱，不是翻唱） */
  async function findOriginal(title, artist) {
    var nt = norm(title), na = mainArtist(artist);
    if (!nt || !na) return null;
    var cands = await search(title + ' ' + artist);
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      var ct = norm(c.title), ca = mainArtist(c.artist);
      if (!ct || !ca) continue;
      if (ct.indexOf(nt) < 0 && nt.indexOf(ct) < 0) continue;
      if (ca.indexOf(na) < 0 && na.indexOf(ca) < 0) continue;
      return c;
    }
    return null;
  }

  var Soda = { search: search, resolve: resolve, lyric: lyric, findOriginal: findOriginal, purge: purge };
  if (typeof module !== 'undefined' && module.exports) module.exports = Soda;
  else global.Soda = Soda;
})(typeof window !== 'undefined' ? window : globalThis);
