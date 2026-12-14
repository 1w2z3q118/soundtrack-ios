/*
 * player.js — 播放兜底解析链（对应安卓 PlayerService.java 的解析顺序）
 * 顺序：咪咕/酷狗 → QQ → 汽水原唱；全部失败返回 error，不自动跳曲。
 * 依赖 net.js 与 sources/*。
 */
(function (global) {
  'use strict';
  var Net = global.Net || (typeof require !== 'undefined' ? require('./net.js') : null);
  var Migu = global.Migu || (typeof require !== 'undefined' ? require('./sources/migu.js') : null);
  var Kugou = global.Kugou || (typeof require !== 'undefined' ? require('./sources/kugou.js') : null);
  var QQ = global.QQ || (typeof require !== 'undefined' ? require('./sources/qq.js') : null);
  var Soda = global.Soda || (typeof require !== 'undefined' ? require('./sources/soda.js') : null);

  /**
   * 解析一条曲目。
   * 输入 track：{hash,hq,title,artist,cover,qqMid,sodaTid}
   * 返回 {uri,via,qqMid,sodaTid,cover,error}
   */
  async function resolveTrack(t) {
    var out = { uri: '', via: '', qqMid: t.qqMid || '', sodaTid: t.sodaTid || '', cover: t.cover || '', error: '' };
    var u = '';

    // 1) 咪咕 / 酷狗
    if (t.hash && t.hash.indexOf('migu|') === 0) {
      var parts = t.hash.split('|');
      if (parts.length >= 3) u = await Migu.resolve(parts[1], parts[2]);
    } else if (t.hash) {
      u = await Kugou.resolveBest(t.hq || '', t.hash);
    }

    // 2) QQ 兜底
    if (!u) {
      try {
        var mid = out.qqMid;
        if (!mid) mid = await QQ.findMid(t.title, t.artist);
        if (mid) {
          var qu = await QQ.resolve(mid);
          if (qu) {
            u = qu;
            out.via = 'qq';
            out.qqMid = mid;
          }
        }
      } catch (e) {}
    }

    // 3) 汽水原唱兜底
    if (!u) {
      try {
        var cand = await Soda.findOriginal(t.title, t.artist);
        if (cand) {
          var r = await Soda.resolve(cand.tid);
          if (r && r.full && r.url) {
            u = r.url;
            out.sodaTid = cand.tid;
            if (!out.cover) out.cover = r.cover;
            out.via = 'soda';
          }
        }
      } catch (e) {}
    }

    if (!u) {
      out.error = '《' + t.title + '》咪咕/QQ/汽水都没拿到音源，放不了';
      return out;
    }
    out.uri = u;
    return out;
  }

  /** 综合取歌词：优先 KRC 逐字，回退 LRC。返回 {krc, lrc} */
  async function lyricFor(t) {
    var res = { krc: '', lrc: '' };
    try {
      if (t.hash && t.hash.indexOf('migu|') === 0) {
        var p = t.hash.split('|');
        res.lrc = await Migu.lyric(p[1], p[2]);
      } else if (t.hash) {
        res.krc = await Kugou.krc(t.hash);
        res.lrc = await Kugou.lyric(t.hash);
      } else if (t.qqMid) {
        res.lrc = await QQ.lyric(t.qqMid);
      } else if (t.sodaTid) {
        res.lrc = await Soda.lyric(t.sodaTid);
      }
    } catch (e) {}
    return res;
  }

  var Player = { resolveTrack: resolveTrack, lyricFor: lyricFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = Player;
  else global.Player = Player;
})(typeof window !== 'undefined' ? window : globalThis);
