/*
 * playlist.js — 歌单导入解析：QQ / 酷我 / 咪咕 / 酷狗 / 纯文本清单
 * 对应安卓 Playlist.java。依赖 net.js。
 */
(function (global) {
  'use strict';
  var Net = global.Net || (typeof require !== 'undefined' ? require('../net.js') : null);

  function pickId(url, keys) {
    for (var i = 0; i < keys.length; i++) {
      var re = new RegExp('[?&]' + keys[i] + '=([^&\\s#]+)');
      var m = re.exec(url);
      if (m) return m[1];
    }
    var d = /\d{5,}/.exec(url);
    return d ? d[0] : '';
  }

  function firstNonEmpty() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    return '';
  }

  /* ---------------- 酷狗 ---------------- */
  function kgSign(api) {
    var q = api.indexOf('?') >= 0 ? api.substring(api.indexOf('?') + 1) : '';
    var parts = q.split('&').filter(Boolean).sort();
    var KEY = 'OIlwieks28dk2k092lksi2UIkp';
    return Net.md5(KEY + parts.join('') + KEY);
  }

  async function parseKugou(url) {
    var id = pickId(url, ['specialid', 'id']);
    if (!id) throw new Error('未找到歌单 ID');
    var h = {
      'User-Agent': 'Android9-AndroidPhone-11239-18-0-playlist-wifi',
      'x-router': 'pubsongscdn.kugou.com',
      'mid': '239526275778893399526700786998289824956',
      'dfid': '-'
    };
    var tracks = [];
    var page = 1, total = -1;
    while (page <= 10) {
      var api = 'http://gatewayretry.kugou.com/v2/get_other_list_file'
        + '?specialid=' + id + '&need_sort=1&module=CloudMusic&clientver=11239'
        + '&pagesize=300&specalidpgc=' + id + '&userid=0&page=' + page
        + '&type=0&area_code=1&appid=1005';
      var body = await Net.get(api + '&signature=' + kgSign(api), h);
      if (!body) break;
      var root = JSON.parse(body);
      var data = root.data;
      if (!data) break;
      if (total < 0) total = data.count || 0;
      var info = data.info;
      if (!info || !info.length) break;

      info.forEach(function (it) {
        var full = String(it.name || '').trim();
        if (!full) return;
        var title = full, artist = '';
        var sep = full.indexOf(' - ');
        if (sep > 0) {
          artist = full.substring(0, sep).trim();
          title = full.substring(sep + 3).trim();
        }
        var albumId = it.album_id || '';
        tracks.push({
          title: title, artist: artist, album: '',
          cover: albumId ? 'https://imge.kugou.com/stdmusic/240/' + albumId + '.jpg' : '',
          source: '酷狗', mid: '', hash: it.hash || '', duration: it.timelen || 0
        });
      });
      if (total > 0 && tracks.length >= total) break;
      if (info.length < 300) break;
      page++;
    }
    if (!tracks.length) throw new Error('歌单曲目为空');
    return { name: '酷狗歌单 ' + id, source: '酷狗', tracks: tracks };
  }

  /* ---------------- QQ ---------------- */
  async function parseQq(url) {
    var id = pickId(url, ['disstid', 'id']);
    if (!id) throw new Error('未找到歌单 ID');
    var h = { 'Referer': 'https://y.qq.com/n/ryqq/playlist/' + id, 'Accept': 'application/json, text/plain, */*' };
    var u = 'https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg'
      + '?disstid=' + id + '&type=1&json=1&utf8=1&onlysong=0&format=json';
    var body = await Net.get(u, h);
    if (!body) throw new Error('接口无响应');
    var root = JSON.parse(body);
    if ((root.code || 0) !== 0) throw new Error('歌单可能为私密或已删除');
    var cd = root.cdlist;
    if (!cd || !cd.length) throw new Error('歌单为空');
    var info = cd[0];
    var name = info.dissname || 'QQ 歌单';
    var sl = info.songlist || info.list || [];

    var tracks = [];
    sl.forEach(function (it) {
      var title = String(it.songname || '').trim();
      if (!title) return;
      var ar = '';
      if (it.singer && it.singer.length) ar = it.singer.map(function (x) { return x ? x.name : ''; }).join('/');
      var albumMid = it.albummid || '';
      tracks.push({
        title: title, artist: ar, album: it.albumname || '',
        cover: albumMid ? 'https://y.qq.com/music/photo_new/T002R300x300M000' + albumMid + '.jpg' : '',
        source: 'QQ', mid: it.songmid || ''
      });
    });
    if (!tracks.length) throw new Error('歌单曲目为空');
    return { name: name, source: 'QQ', tracks: tracks };
  }

  /* ---------------- 酷我 ---------------- */
  async function parseKuwo(url) {
    var id = pickId(url, ['pid', 'id']);
    if (!id) throw new Error('未找到歌单 ID');
    var h = { 'Referer': 'https://www.kuwo.cn/', 'Accept': 'application/json, text/plain, */*' };
    var u = 'https://m.kuwo.cn/newh5app/wapi/api/www/playlist/playListInfo?pid=' + id + '&pn=1&rn=100';
    var body = await Net.get(u, h);
    if (!body) throw new Error('接口无响应');
    var root = JSON.parse(body);
    var data = root.data;
    if (!data) throw new Error('歌单可能为私密或已删除');
    var name = data.name || '酷我歌单';
    var list = data.musicList || [];

    var tracks = [];
    list.forEach(function (it) {
      var title = firstNonEmpty(it.SONGNAME, it.name, it.songName).trim();
      if (!title) return;
      tracks.push({
        title: title,
        artist: firstNonEmpty(it.ARTIST, it.artist),
        album: firstNonEmpty(it.ALBUM, it.album),
        cover: firstNonEmpty(it.hts_MVPIC, it.albumpic, it.pic),
        source: '酷我', mid: ''
      });
    });
    if (!tracks.length) throw new Error('歌单曲目为空');
    return { name: name, source: '酷我', tracks: tracks };
  }

  /* ---------------- 咪咕 ---------------- */
  async function parseMigu(url) {
    var id = pickId(url, ['playlistId', 'id']);
    if (!id) throw new Error('未找到歌单 ID');
    var h = {
      'Accept': 'application/json, text/plain, */*',
      'Origin': 'https://h5.nf.migu.cn',
      'Referer': 'https://h5.nf.migu.cn/',
      'ua': 'Android_migu',
      'version': '6.8.8',
      'channel': '014021I'
    };
    var u = 'https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0?pageNo=1&pageSize=50&playlistId=' + id;
    var body = await Net.get(u, h);
    if (!body) throw new Error('接口无响应');
    var root = JSON.parse(body);
    var data = root.data;
    if (!data) throw new Error('歌单可能为私密或已删除');
    var list = data.songList || [];

    var name = '咪咕歌单';
    try {
      var meta = await Net.get('https://app.c.nf.migu.cn/resource/playlist/v2.0?playlistId=' + id, h);
      if (meta) {
        var mr = JSON.parse(meta);
        if (mr.data) name = mr.data.title || name;
      }
    } catch (e) {}

    var tracks = [];
    list.forEach(function (it) {
      var title = firstNonEmpty(it.name, it.songName).trim();
      if (!title) return;
      var ar = '';
      var singers = it.singers || it.singerList;
      if (singers && singers.length) ar = singers.map(function (x) { return x ? x.name : ''; }).join('/');
      var album = it.album || '';
      if (!album && it.albums && it.albums.length) album = it.albums[0].name || '';
      var cid = it.contentId || '', coid = it.copyrightId || '';
      tracks.push({
        title: title, artist: ar, album: album, cover: '',
        source: '咪咕', mid: '', hash: cid ? 'migu|' + cid + '|' + coid : ''
      });
    });
    if (!tracks.length) throw new Error('歌单曲目为空');
    return { name: name, source: '咪咕', tracks: tracks };
  }

  /* ---------------- 纯文本清单 ---------------- */
  function parseText(text) {
    var lines = text.split(/\r?\n/);
    var tracks = [];
    var lineRe = /^(.*?)\s*[-—–|·]\s*(.*)$/;
    lines.forEach(function (ln) {
      ln = ln.trim();
      if (!ln) return;
      var title, artist = '';
      var lm = lineRe.exec(ln);
      if (lm) { title = lm[1].trim(); artist = lm[2].trim(); }
      else title = ln;
      if (!title) return;
      tracks.push({ title: title, artist: artist, album: '', cover: '', source: '清单', mid: '' });
    });
    if (!tracks.length) throw new Error('未识别到曲目');
    return { name: '导入清单', source: '文本', tracks: tracks };
  }

  /** 入口：输入分享链接或多行文本；返回 {name,source,tracks} 或 {error} */
  async function parse(input) {
    var out = {};
    var text = (input || '').trim();
    if (!text) return { error: '请粘贴歌单链接或曲目清单' };

    var urlM = /https?:\/\/\S+/.exec(text);
    var url = urlM ? urlM[0] : '';

    try {
      if (!url) return parseText(text);
      var host = url.toLowerCase();
      if (host.indexOf('y.qq.com') >= 0 || host.indexOf('qqmusic') >= 0) return await parseQq(url);
      if (host.indexOf('kuwo.cn') >= 0) return await parseKuwo(url);
      if (host.indexOf('nf.migu.cn') >= 0) return await parseMigu(url);
      if (host.indexOf('kugou.com') >= 0) return await parseKugou(url);
      if (host.indexOf('163.com') >= 0) return { error: '网易云歌单需要人机验证，暂未接入，可粘贴曲目清单' };
      return parseText(text);
    } catch (e) {
      return { error: '歌单解析失败：' + (e && e.message ? e.message : '未知') };
    }
  }

  var Playlist = { parse: parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = Playlist;
  else global.Playlist = Playlist;
})(typeof window !== 'undefined' ? window : globalThis);
