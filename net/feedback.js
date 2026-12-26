/* グミゲーム「ご意見・不具合」窓口
   各ゲームのトップ画面（#home が見えている間）とポータルに「ご意見」ボタンを出す。
   かんたん（えらぶだけ）／チャット（会話で）／おくったもの（対応の進み具合）の3タブ。
   送信先: 公開MQTTブローカーに retained で置く → GitHub Actions が拾って Issue にする → ack を返す。
   進み具合（受付済み→対応中→解決済み／見送り）は GitHub の公開API（Issue の状態と、開発者の返事）から読む。
   状態が変わると収集の Action が fb/st/<id> で合図し、ボタンの赤丸とトーストで知らせる。
   送った文面はプレイヤーが書いたデータ。どこでも textContent でしか表示しない。 */
(function () {
  'use strict';
  if (window.__ggfb) return; window.__ggfb = 1;
  var Q = new URLSearchParams(location.search);
  var BROKERS = Q.get('broker') ? Q.get('broker').split(',') : [
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt'
  ];
  var NS = (Q.get('fbns') || 'gumigames-k7q2') + '/fb/';
  var GH = Q.get('fbgh') || 'https://api.github.com/repos/matsumura-hamanasu/games';
  var APP = String(window.GG_APP || 'portal').replace(/[^a-z0-9_-]/gi, '');
  var NAMES = { portal: 'ゲーム一覧', 'gummy-game': 'グミ・ショット', 'gummy-fps': 'グミファイト', 'gumi-bridge': 'グミのびーる橋', 'gummy-stick': 'くっつきグミ', 'gummy-escape': 'ぷるぷる脱出' };
  var GAMES = ['gummy-game', 'gummy-fps', 'gumi-bridge', 'gummy-stick', 'gummy-escape'];
  var CATS = [
    { k: 'bug', t: '不具合がある', ph: '例: ステージ3でボタンがきかない' },
    { k: 'hard', t: 'むずかしい', ph: '例: 2-4 がどうしてもクリアできない' },
    { k: 'easy', t: 'かんたんすぎ', ph: '例: もっと手ごたえがほしい' },
    { k: 'idea', t: 'こうしてほしい', ph: '例: 新しいグミを追加してほしい' },
    { k: 'like', t: 'ここが好き', ph: '例: 跳ねる音が気持ちいい' },
    { k: 'other', t: 'その他', ph: '自由に書いてね' }
  ];
  var GAME_CHIPS = GAMES.map(function (g) { return { k: g, t: NAMES[g] }; }).concat([{ k: 'portal', t: 'ゲーム全体' }]);
  var WHERE = ['タイトル画面', 'あそんでいる時', 'クリア・ゲームオーバーの時', 'メニュー・設定', 'オンライン対戦・協力'];
  var MAXLEN = 800;
  var POS = { 'gummy-game': [12, 64], 'gumi-bridge': [10, 97], 'gummy-stick': [14, 64], 'gummy-escape': [14, 64, 1], 'gummy-fps': [72, 16, 0, 136] };
  var HOME = { 'gummy-fps': 'title' };

  /* ---------- 保存 ---------- */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function rid(n) { var s = '', a = 'abcdefghijkmnpqrstuvwxyz23456789', r = new Uint8Array(n); crypto.getRandomValues(r); for (var i = 0; i < n; i++) s += a[r[i] % a.length]; return s; }
  function load() { try { var v = JSON.parse(lsGet('ggfb_items') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function save(list) { lsSet('ggfb_items', JSON.stringify(list.slice(-100))); }
  var UID = lsGet('ggfb_uid'); if (!/^[a-z0-9]{12}$/.test(UID || '')) { UID = rid(12); lsSet('ggfb_uid', UID); }

  /* ---------- 直前のエラー（不具合の手がかりとして添える） ---------- */
  var ERRS = [];
  function pushErr(m) { m = String(m || '').slice(0, 200); if (m && ERRS.indexOf(m) < 0) { ERRS.push(m); if (ERRS.length > 3) ERRS.shift(); } }
  window.addEventListener('error', function (e) { pushErr((e.message || 'error') + (e.lineno ? ' @' + e.lineno : '')); });
  window.addEventListener('unhandledrejection', function (e) { pushErr('rejection: ' + (e.reason && e.reason.message || e.reason)); });

  /* ---------- 個人情報らしきものを消す ---------- */
  function mask(s) {
    var hit = false;
    s = String(s || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
    s = s.replace(/[A-Za-z0-9._%+-]+[@＠][A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, function () { hit = true; return '［けしました］'; });
    s = s.replace(/https?:\/\/\S+/gi, function () { hit = true; return '［けしました］'; });
    s = s.replace(/(?:\+?\d[\d\s\-－‐()（）]{8,}\d)/g, function (m) { if (m.replace(/\D/g, '').length >= 10) { hit = true; return '［けしました］'; } return m; });
    s = s.replace(/[０-９]{10,}/g, function () { hit = true; return '［けしました］'; });
    return { s: s.trim().slice(0, MAXLEN), hit: hit };
  }

  /* ---------- 送受信（MQTT） ---------- */
  var conns = null, ackCbs = [], subbed = {};
  function brokers() {
    if (conns) return conns;
    if (!window.mqtt) return null;
    conns = BROKERS.map(function (url) {
      var c = window.mqtt.connect(url, { clientId: 'ggfb_' + rid(10), clean: true, keepalive: 30, connectTimeout: 8000, reconnectPeriod: 4000, protocolVersion: 4 });
      c.on('message', function (topic, buf) { if (topic.indexOf(NS + 'st/') === 0) onSt(topic.slice((NS + 'st/').length), buf); else onAck(topic, buf); });
      c.on('error', function () {});
      return c;
    });
    return conns;
  }
  function publish(item) {
    var cs = brokers();
    return new Promise(function (res) {
      if (!cs) return res(false);
      var done = false, pending = cs.length;
      var payload = JSON.stringify(item.p);
      var t = setTimeout(function () { if (!done) { done = true; res(false); } }, 12000);
      cs.forEach(function (c) {
        function go() {
          c.publish(NS + 'in/' + item.id, payload, { qos: 1, retain: true }, function (err) {
            pending--;
            if (!err && !done) { done = true; clearTimeout(t); res(true); }
            else if (pending <= 0 && !done) { done = true; clearTimeout(t); res(false); }
          });
        }
        if (c.connected) go(); else c.once('connect', go);
      });
    });
  }
  function watchAcks(ids) {
    var cs = brokers(); if (!cs) return;
    ids.forEach(function (id) {
      if (subbed[id]) return; subbed[id] = 1;
      cs.forEach(function (c) { function go() { c.subscribe(NS + 'ack/' + id, { qos: 0 }); } if (c.connected) go(); c.on('connect', go); });
    });
  }
  function onAck(topic, buf) {
    if (topic.indexOf(NS + 'ack/') !== 0) return;
    var id = topic.slice((NS + 'ack/').length);
    if (!/^[a-z0-9]{10,24}$/.test(id)) return;
    var v; try { v = JSON.parse(String(buf)); } catch (e) { return; }
    var n = v && Number(v.issue);
    if (!(n > 0 && n < 1e7 && Math.floor(n) === n)) return;
    var list = load(), it = list.filter(function (x) { return x.id === id; })[0];
    if (!it || it.issue) return;
    it.issue = n; it.st = 'open'; it.nw = 1; save(list);
    watchStatus();
    ackCbs.forEach(function (f) { f(); });
  }
  function flushOutbox() {
    var list = load(), now = Date.now(), todo = [];
    list.forEach(function (it) {
      if (it.issue || now - it.t > 14 * 864e5) return;
      todo.push(it.id);
      if (!it.sent || now - (it.tryAt || 0) > 2 * 3600e3) todo.resend = (todo.resend || []).concat([it]);
    });
    if (!todo.length) return;
    watchAcks(todo);
    (todo.resend || []).forEach(function (it) {
      publish(it).then(function (ok) { var l = load(); l.forEach(function (x) { if (x.id === it.id) { x.tryAt = Date.now(); if (ok) x.sent = 1; } }); save(l); refresh(); });
    });
  }

  /* ---------- 進み具合（GitHub の公開API） ----------
     状態: open=受付済み → working/review=対応中 → done/answered=解決済み（skip=見送り）。
     収集の Action が状態の変わった Issue を fb/st/<id> に知らせる（中身は「見に来て」の合図だけ）。
     本当の状態とへんじは必ず GitHub から読む（MQTT は誰でも書けるので信じない）。 */
  var TRUST = { OWNER: 1, MEMBER: 1, COLLABORATOR: 1 };
  function trusted(c) { return c && (TRUST[c.author_association] || (c.user && c.user.login === 'github-actions[bot]')); }
  function cleanReply(body) {
    var m = /<!--\s*player-reply\s*-->([\s\S]*?)<!--\s*\/player-reply\s*-->/.exec(String(body || ''));
    if (!m) return '';
    return m[1].replace(/[`*_>#\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);
  }
  function stateOf(is) {
    var labels = (is.labels || []).map(function (l) { return l && l.name; });
    function has(n) { return labels.indexOf(n) >= 0; }
    if (has('fb:skip')) return 'skip';
    if (has('fb:answered')) return 'answered';
    if (is.state === 'closed') return (is.state_reason === 'not_planned') ? 'skip' : 'done';
    if (has('fb:done')) return 'done';
    if (has('needs-approval')) return 'review';
    if (has('fb:working')) return 'working';
    return 'open';
  }
  var FIN = { done: 1, answered: 1, skip: 1, closed: 1 };
  function fetchStatus(force, only) {
    var list = load(), now = Date.now();
    var need = list.filter(function (it) {
      if (!it.issue) return false;
      if (only) return only.indexOf(it.id) >= 0;
      /* 解決後も3日はへんじを待つ */
      if (FIN[it.st] && it.reply && now - (it.fin || 0) > 3 * 864e5) return false;
      if (FIN[it.st] && now - (it.fin || now) > 14 * 864e5) return false;
      return force || now - (it.chk || 0) > 10 * 60e3;
    }).slice(-8);
    need.forEach(function (it) {
      Promise.all([
        fetch(GH + '/issues/' + it.issue, { headers: { Accept: 'application/vnd.github+json' } }).then(function (r) { return r.ok ? r.json() : null; }),
        fetch(GH + '/issues/' + it.issue + '/comments?per_page=100', { headers: { Accept: 'application/vnd.github+json' } }).then(function (r) { return r.ok ? r.json() : null; })
      ]).then(function (a) {
        var is = a[0], cm = a[1]; if (!is) return;
        /* 自分が送ったものの Issue か確かめる（にせの番号を指されても他人の Issue を出さない） */
        if (String(is.body || '').indexOf('<!-- fbid:' + it.id + ' -->') < 0) { var l0 = load(); l0.forEach(function (x) { if (x.id === it.id) { x.issue = 0; x.st = ''; } }); save(l0); refresh(); return; }
        var st = stateOf(is), reply = '';
        (Array.isArray(cm) ? cm : []).forEach(function (c) { if (!trusted(c)) return; var r = cleanReply(c.body); if (r) reply = r; });
        var l = load(), changed = false;
        l.forEach(function (x) {
          if (x.id !== it.id) return;
          if ((x.st || 'open') !== st || (x.reply || '') !== reply) { changed = true; x.nw = 1; }
          if (FIN[st] && !x.fin) x.fin = Date.now();
          x.st = st; x.reply = reply; x.chk = Date.now();
        });
        save(l); refresh();
        if (changed) notify(it.id);
      }).catch(function () {});
    });
  }
  var stSub = {};
  function watchStatus() {
    var cs = brokers(); if (!cs) return;
    load().forEach(function (it) {
      if (!it.issue || stSub[it.id]) return;
      if (FIN[it.st] && it.reply && Date.now() - (it.fin || 0) > 3 * 864e5) return;
      stSub[it.id] = 1;
      cs.forEach(function (c) { function go() { c.subscribe(NS + 'st/' + it.id, { qos: 0 }); } if (c.connected) go(); c.on('connect', go); });
    });
  }
  var stSeen = {};
  function onSt(id, buf) {
    if (!/^[a-z0-9]{10,24}$/.test(id)) return;
    var v; try { v = JSON.parse(String(buf)); } catch (e) { return; }
    var at = v && String(v.at || '').slice(0, 30); if (!at || stSeen[id] === at) return;
    var it = load().filter(function (x) { return x.id === id; })[0];
    if (!it || !it.issue || it.stAt === at) { stSeen[id] = at; return; }
    stSeen[id] = at;
    var l = load(); l.forEach(function (x) { if (x.id === id) x.stAt = at; }); save(l);
    /* 合図が続いても GitHub を叩きすぎない */
    setTimeout(function () { fetchStatus(true, [id]); }, 300 + Math.random() * 1500);
  }
  var noted = {};
  function notify(id) {
    refreshDot();
    if (isOpen && cur === 'mine') return;
    var it = load().filter(function (x) { return x.id === id; })[0]; if (!it) return;
    var key = id + ':' + it.st + ':' + (it.reply || '').length; if (noted[key]) return; noted[key] = 1;
    var msg = it.st === 'done' ? 'ご意見が「解決済み」になったよ！ へんじが とどいています'
      : it.st === 'answered' ? 'ご意見に へんじが とどいたよ'
      : it.st === 'working' || it.st === 'review' ? 'ご意見が「対応中」になったよ'
      : it.st === 'skip' ? 'ご意見に へんじが とどいたよ'
      : it.reply ? 'ご意見に へんじが とどいたよ' : '';
    if (msg && fab && !fab.hidden) { toast(msg, 4200); blip('msg'); }
  }

  /* ---------- 送る ---------- */
  function canSend() { return true; } /* 送信数の制限なし（2026-12-21 オーナー指示） */
  function send(game, cat, where, text, chat) {
    game = NAMES[game] ? game : APP;
    var m = mask(text), cm = (chat || []).map(function (s) { return mask(s); });
    var hit = m.hit || cm.some(function (x) { return x.hit; });
    var it = {
      id: rid(16), t: Date.now(), cat: cat, app: game, text: m.s || (chat || []).join(' / ').slice(0, 80),
      p: {
        v: 1, app: game, from: APP, cat: cat, where: String(where || '').slice(0, 40), text: m.s,
        chat: cm.map(function (x) { return x.s.slice(0, 300); }).filter(Boolean).slice(0, 12),
        ctx: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1, ua: navigator.userAgent.slice(0, 160), lang: navigator.language, path: location.pathname.slice(0, 60), err: ERRS.slice() },
        u: UID, at: new Date().toISOString()
      }
    };
    var list = load(); list.push(it); save(list);
    watchAcks([it.id]);
    publish(it).then(function (ok) { var l = load(); l.forEach(function (x) { if (x.id === it.id) { x.tryAt = Date.now(); if (ok) x.sent = 1; } }); save(l); refresh(); });
    return hit;
  }

  /* ---------- 紙を閉じた直後の指 ----------
     閉じていく紙は指を通す。そのかわり、閉じた所をすぐもう一度押した指（0.35秒・40px以内）は、下のゲームやボタンに渡さない。
     transfer.js・more-games.js も、閉じる時に ggShut を呼ぶ */
  var shutAt = -1e9, dud = false, dn = [-99, -99];
  window.ggShut = function (nodes) { shutAt = performance.now(); nodes.forEach(function (n) { n.style.pointerEvents = 'none'; n.inert = true; }); };
  window.addEventListener('pointerdown', function (e) { var t = performance.now(); dud = t - shutAt < 350 && Math.hypot(e.clientX - dn[0], e.clientY - dn[1]) < 40; if (dud) shutAt = t; dn = [e.clientX, e.clientY]; }, true);
  ['pointerdown', 'touchstart', 'mousedown', 'click'].forEach(function (ev) { window.addEventListener(ev, function (e) { if (!dud || !e.isTrusted || (ev === 'click' && !e.detail)) return; e.stopImmediatePropagation(); if (ev === 'click') e.preventDefault(); }, { capture: true, passive: ev === 'touchstart' }); });

  /* ---------- 見た目 ---------- */
  var css = '' +
    '.ggfb-fab{position:fixed;z-index:2147483000;top:calc(env(safe-area-inset-top,0px) + var(--ggfb-top,64px));right:calc(env(safe-area-inset-right,0px) + 12px);display:flex;align-items:center;gap:6px;height:40px;padding:0 14px 0 11px;border:0;border-radius:999px;background:#fff;color:#2a1630;font:800 14px/1 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;box-shadow:0 3px 0 rgba(42,22,48,.18),0 6px 16px rgba(42,22,48,.16);cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .12s cubic-bezier(.23,1,.32,1),opacity .2s;touch-action:manipulation}' +
    '.ggfb-fab::after{content:"";position:absolute;inset:-4px -2px}' +
    '.ggfb-fab.ic{width:44px;height:44px;padding:0;justify-content:center}.ggfb-fab.ic span{display:none}.ggfb-fab.ic svg{width:22px;height:22px}.ggfb-fab:active{transform:scale(.95)}.ggfb-fab[hidden]{display:none}' +
    '.ggfb-fab svg{width:20px;height:20px;flex:none}.ggfb-fab .dot{position:absolute;top:-3px;right:-3px;width:12px;height:12px;border-radius:50%;background:#ff4f86;border:2px solid #fff}' +
    '.ggfb-back{position:fixed;inset:0;z-index:2147483001;background:rgba(30,12,36,.42);opacity:0;transition:opacity .2s}' +
    '.ggfb-back.on{opacity:1}' +
    '.ggfb-sheet{position:fixed;left:0;right:0;bottom:0;z-index:2147483002;max-width:520px;margin:0 auto;height:min(86vh,720px);height:min(86dvh,720px);display:flex;flex-direction:column;background:#fff8fb;color:#2a1630;border-radius:24px 24px 0 0;box-shadow:0 -8px 30px rgba(30,12,36,.25);transform:translateY(105%);transition:transform .32s cubic-bezier(.23,1,.32,1);font:500 15px/1.5 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;padding-bottom:env(safe-area-inset-bottom,0px);touch-action:pan-y}' +
    '.ggfb-sheet.on{transform:none}.ggfb-sheet *{box-sizing:border-box}' +
    '.ggfb-grab{width:44px;height:5px;border-radius:3px;background:#e7cfdc;margin:8px auto 0}' +
    '.ggfb-hd{display:flex;align-items:center;gap:8px;padding:8px 12px 6px 18px}' +
    '.ggfb-hd h2{flex:1;margin:0;font-size:18px;font-weight:800;letter-spacing:.01em}' +
    '.ggfb-x{width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:#7a6280;cursor:pointer;display:grid;place-items:center}.ggfb-x svg{width:22px;height:22px}' +
    '.ggfb-tabs{display:flex;gap:4px;margin:0 14px;padding:4px;background:#f6e3ee;border-radius:999px}' +
    '.ggfb-tab{flex:1;height:38px;white-space:nowrap;padding:0 4px;border:0;border-radius:999px;background:transparent;color:#7a6280;font:800 14px/1 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;cursor:pointer;transition:background .15s,color .15s}' +
    '.ggfb-tab[aria-selected=true]{background:#fff;color:#2a1630;box-shadow:0 2px 0 rgba(42,22,48,.08)}' +
    '.ggfb-tab .n{display:inline-block;min-width:18px;margin-left:4px;padding:0 5px;border-radius:9px;background:#ff4f86;color:#fff;font-size:11px;line-height:18px;font-variant-numeric:tabular-nums}' +
    '.ggfb-body{flex:1;overflow:auto;padding:14px 16px 8px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}' +
    '.ggfb-lbl{margin:2px 0 8px;font-weight:800;font-size:15px}.ggfb-lbl small{font-weight:500;color:#7a6280;margin-left:6px;font-size:12px}' +
    '.ggfb-chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}' +
    '.ggfb-chip{min-height:44px;padding:0 15px;border:2px solid #f0d4e4;border-radius:999px;background:#fff;color:#2a1630;font:700 14px/1 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;cursor:pointer;transition:transform .12s cubic-bezier(.23,1,.32,1),background .15s,border-color .15s}' +
    '.ggfb-chip:active{transform:scale(.96)}.ggfb-chip[aria-pressed=true]{background:#ff4f86;border-color:#ff4f86;color:#fff}' +
    '.ggfb-ta{width:100%;min-height:104px;resize:none;padding:12px 14px;border:2px solid #f0d4e4;border-radius:16px;background:#fff;color:inherit;font:500 16px/1.5 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;outline:none}' +
    '.ggfb-ta:focus,.ggfb-in:focus{border-color:#ff8fb1}' +
    '.ggfb-meta{display:flex;justify-content:space-between;gap:8px;margin:6px 2px 0;color:#7a6280;font-size:12px}' +
    '.ggfb-note{margin:12px 2px 0;color:#7a6280;font-size:12px;line-height:1.55}' +
    '.ggfb-ft{padding:10px 16px 14px;background:linear-gradient(rgba(255,248,251,0),#fff8fb 30%)}' +
    '.ggfb-go{width:100%;height:56px;border:0;border-radius:999px;background:#ff4f86;color:#fff;font:800 18px/1 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;letter-spacing:.04em;box-shadow:0 4px 0 #d9336a;cursor:pointer;transition:transform .12s cubic-bezier(.23,1,.32,1),box-shadow .12s,opacity .15s}' +
    '.ggfb-go:active{transform:translateY(3px);box-shadow:0 1px 0 #d9336a}.ggfb-go:disabled{opacity:.4;cursor:default;transform:none;box-shadow:0 4px 0 #d9336a}' +
    '.ggfb-done{display:flex;flex-direction:column;align-items:center;text-align:center;padding:36px 10px 10px}' +
    '.ggfb-done .ok{width:84px;height:84px;border-radius:50%;background:#3cc26b;display:grid;place-items:center;box-shadow:0 5px 0 #2a9a52;animation:ggfbPop .5s cubic-bezier(.34,1.56,.64,1)}' +
    '.ggfb-done .ok svg{width:44px;height:44px}.ggfb-done h3{margin:18px 0 6px;font-size:21px;font-weight:800}.ggfb-done p{margin:0;color:#7a6280}' +
    '.ggfb-sub{margin-top:18px;height:44px;padding:0 18px;border:2px solid #f0d4e4;border-radius:999px;background:#fff;color:#2a1630;font:800 14px/1 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;cursor:pointer}' +
    '@keyframes ggfbPop{0%{transform:scale(.6);opacity:0}100%{transform:none;opacity:1}}' +
    '.ggfb-chat{display:flex;flex-direction:column;gap:10px}' +
    '.ggfb-b{max-width:84%;padding:10px 14px;border-radius:20px;white-space:pre-wrap;word-break:break-word;animation:ggfbIn .22s cubic-bezier(.23,1,.32,1)}' +
    '.ggfb-b.bot{align-self:flex-start;background:#fff;border-bottom-left-radius:6px;box-shadow:0 2px 0 rgba(42,22,48,.06)}' +
    '.ggfb-b.me{align-self:flex-end;background:#ff4f86;color:#fff;border-bottom-right-radius:6px}' +
    '.ggfb-row{display:flex;align-items:flex-end;gap:8px}.ggfb-av{width:32px;height:32px;flex:none;border-radius:50%;background:#ffd9e6;display:grid;place-items:center}.ggfb-av svg{width:24px;height:24px}' +
    '@keyframes ggfbIn{0%{transform:translateY(6px) scale(.97);opacity:0}100%{transform:none;opacity:1}}' +
    '.ggfb-qr{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:2px}' +
    '.ggfb-typing{align-self:flex-start;display:flex;gap:4px;padding:14px 16px;background:#fff;border-radius:20px;border-bottom-left-radius:6px}.ggfb-typing i{width:7px;height:7px;border-radius:50%;background:#d7b8c8;animation:ggfbDot 1s infinite}.ggfb-typing i:nth-child(2){animation-delay:.15s}.ggfb-typing i:nth-child(3){animation-delay:.3s}' +
    '@keyframes ggfbDot{50%{transform:translateY(-4px);background:#ff8fb1}}' +
    '.ggfb-bar{display:flex;gap:8px;padding:10px 12px 12px;border-top:1px solid #f3dde9;background:#fff8fb}' +
    '.ggfb-in{flex:1;height:48px;padding:0 16px;border:2px solid #f0d4e4;border-radius:999px;background:#fff;color:inherit;font:500 16px/1 "M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif;outline:none}' +
    '.ggfb-snd{width:48px;height:48px;flex:none;border:0;border-radius:50%;background:#ff4f86;color:#fff;display:grid;place-items:center;cursor:pointer;transition:transform .12s cubic-bezier(.23,1,.32,1),opacity .15s}.ggfb-snd:active{transform:scale(.92)}.ggfb-snd:disabled{opacity:.4}.ggfb-snd svg{width:22px;height:22px}' +
    '.ggfb-item{background:#fff;border-radius:18px;padding:12px 14px;margin-bottom:10px;box-shadow:0 2px 0 rgba(42,22,48,.06)}' +
    '.ggfb-item .top{display:flex;align-items:center;gap:8px;font-size:12px;color:#7a6280}.ggfb-item .txt{margin-top:6px;word-break:break-word}' +
    '.ggfb-st{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;font-weight:800;font-size:12px;color:#fff;background:#b9a3c0}' +
    '.ggfb-st{flex:none}.ggfb-st.open{background:#3d7bff}.ggfb-st.working,.ggfb-st.review{background:#ff8a2f}.ggfb-st.done,.ggfb-st.answered{background:#3cc26b}.ggfb-st.skip,.ggfb-st.closed{background:#b9a3c0}' +
    '.ggfb-reply{margin-top:8px;padding:8px 12px;border-radius:12px;background:#fff1f6;font-size:14px}.ggfb-reply b{display:block;font-size:11px;color:#d9336a}' +
    '.ggfb-reply.fin{background:#eaf9ef}.ggfb-reply.fin b{color:#23934b}.ggfb-reply.skip{background:#f4eef6}.ggfb-reply.skip b{color:#7a6280}' +
    '.ggfb-item.nw{box-shadow:0 0 0 2px #ff4f86,0 2px 0 rgba(42,22,48,.06)}.ggfb-item .meta{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ggfb-item .new{flex:none;padding:0 7px;border-radius:999px;background:#ff4f86;color:#fff;font-weight:800;font-size:10px;line-height:18px}' +
    '.ggfb-steps{display:flex;align-items:flex-start;margin:12px 2px 2px}.ggfb-steps.off{opacity:.45;filter:grayscale(1)}' +
    '.ggfb-step{flex:none;width:58px;display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;font-weight:800;color:#b9a3c0}' +
    '.ggfb-step i{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:12px;background:#f1e4ec;color:#b9a3c0}.ggfb-step i svg{width:16px;height:16px}' +
    '.ggfb-step.on{color:#2a1630}.ggfb-step.on i{background:#3cc26b;color:#fff}.ggfb-step.now i{background:#ff8a2f;box-shadow:0 0 0 4px rgba(255,138,47,.22)}.ggfb-step.now:first-child i{background:#3d7bff;box-shadow:0 0 0 4px rgba(61,123,255,.2)}.ggfb-step.now:last-child i{background:#3cc26b;box-shadow:0 0 0 4px rgba(60,194,107,.22)}' +
    '.ggfb-bar2{flex:1;height:4px;margin:11px -14px 0;border-radius:2px;background:#f1e4ec}.ggfb-bar2.on{background:#3cc26b}' +
    '.ggfb-empty{text-align:center;color:#7a6280;padding:40px 10px}' +
    '.ggfb-toast{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 24px);z-index:2147483003;transform:translate(-50%,20px);opacity:0;padding:10px 16px;border-radius:999px;background:#2a1630;color:#fff;font:700 14px/1.3 "M PLUS Rounded 1c",system-ui,sans-serif;transition:transform .25s cubic-bezier(.23,1,.32,1),opacity .2s;pointer-events:none;max-width:90vw;text-align:center}.ggfb-toast.on{transform:translate(-50%,0);opacity:1}' +
    '@media (prefers-reduced-motion:reduce){.ggfb-sheet,.ggfb-back,.ggfb-fab{transition:opacity .15s}.ggfb-sheet{transform:none;opacity:0}.ggfb-sheet.on{opacity:1}.ggfb-b,.ggfb-done .ok{animation:none}.ggfb-typing i{animation:none}}';

  var ICON = {
    talk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M4 5.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17.5H4A1.5 1.5 0 0 1 2.5 16V7A1.5 1.5 0 0 1 4 5.5z" fill="#ffd9e6"/><circle cx="8" cy="11.5" r=".6" fill="currentColor"/><circle cx="12" cy="11.5" r=".6" fill="currentColor"/><circle cx="16" cy="11.5" r=".6" fill="currentColor"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    bear: '<svg viewBox="0 0 40 40"><circle cx="11" cy="10" r="6" fill="#ff7aa2"/><circle cx="29" cy="10" r="6" fill="#ff7aa2"/><ellipse cx="20" cy="23" rx="15" ry="14" fill="#ff7aa2"/><ellipse cx="20" cy="18" rx="10" ry="6" fill="#fff" opacity=".35"/><circle cx="15" cy="22" r="2" fill="#2a1630"/><circle cx="25" cy="22" r="2" fill="#2a1630"/><path d="M17 27q3 3 6 0" stroke="#2a1630" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>'
  };

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function svg(e, k) { e.insertAdjacentHTML('beforeend', ICON[k]); return e; }

  /* ---------- 効果音（静かなポン） ---------- */
  var AC = null;
  function blip(kind) {
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      var t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
      var f = kind === 'ok' ? [660, 990] : kind === 'msg' ? [520, 620] : [440, 560];
      o.type = 'sine'; o.frequency.setValueAtTime(f[0], t); o.frequency.exponentialRampToValueAtTime(f[1], t + .08);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(kind === 'ok' ? .16 : .08, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + (kind === 'ok' ? .35 : .14));
      o.connect(g).connect(AC.destination); o.start(t); o.stop(t + .4);
      if (kind === 'ok') { var o2 = AC.createOscillator(), g2 = AC.createGain(); o2.type = 'sine'; o2.frequency.setValueAtTime(1320, t + .1); g2.gain.setValueAtTime(.0001, t + .1); g2.gain.exponentialRampToValueAtTime(.1, t + .11); g2.gain.exponentialRampToValueAtTime(.0001, t + .45); o2.connect(g2).connect(AC.destination); o2.start(t + .1); o2.stop(t + .5); }
    } catch (e) {}
  }
  function buzz() { try { navigator.vibrate && navigator.vibrate(12); } catch (e) {} }

  /* ---------- 組み立て ---------- */
  var fab, back, sheet, tabs = {}, bodyEl, footEl, cur = 'easy', isOpen = false, toastEl;
  var easy = { game: APP === 'portal' ? null : APP, cat: null, where: null, text: '' };
  var chat = { step: 0, cat: null, where: null, lines: [], log: [] };

  function build() {
    var st = el('style'); st.textContent = css; document.head.appendChild(st);
    fab = el('button', 'ggfb-fab'); fab.type = 'button'; fab.setAttribute('aria-label', 'ご意見・不具合をおくる');
    svg(fab, 'talk'); fab.appendChild(el('span', '', 'ご意見'));
    fab.addEventListener('click', function (e) { e.stopPropagation(); open(); });
    ['pointerdown', 'touchstart', 'mousedown'].forEach(function (ev) { fab.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true }); });
    document.body.appendChild(fab);
    toastEl = el('div', 'ggfb-toast'); document.body.appendChild(toastEl);
    /* 各ゲームの上部バー（右上の丸ボタン）の左どなりに並べる。ゲーム側の位置が変わったらここを直す */
    var pos = POS[APP]; if (pos) { fab.style.setProperty('--ggfb-top', pos[0] + 'px'); fab.style.right = 'calc(env(safe-area-inset-right,0px) + ' + pos[1] + 'px' + (APP === 'gummy-stick' ? ' + max(0px,(100vw - 520px)/2)' : '') + ')'; if (pos[2]) fab.classList.add('ic'); if (pos[3] != null) { var ps = document.createElement('style'); ps.textContent = '@media (orientation:portrait){.ggfb-fab{--ggfb-top:' + pos[3] + 'px!important}}'; document.head.appendChild(ps); } }
    if (APP === 'portal') { fab.style.top = 'auto'; fab.style.bottom = 'calc(env(safe-area-inset-bottom,0px) + 16px)'; }
    refreshDot();
  }
  function toast(t, ms) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { toastEl.classList.remove('on'); }, ms || 2600); }

  function stopAll(e) { e.stopPropagation(); }
  function open(tab) {
    if (isOpen) return; isOpen = true; buzz(); blip();
    back = el('div', 'ggfb-back'); sheet = el('div', 'ggfb-sheet');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'ご意見・不具合をおくる');
    ['pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'wheel'].forEach(function (ev) { sheet.addEventListener(ev, stopAll); back.addEventListener(ev, stopAll); });
    back.addEventListener('click', close);
    sheet.appendChild(el('div', 'ggfb-grab'));
    var hd = el('div', 'ggfb-hd'); hd.appendChild(el('h2', '', 'ご意見・不具合をおくる'));
    var x = el('button', 'ggfb-x'); x.type = 'button'; x.setAttribute('aria-label', 'とじる'); svg(x, 'x'); x.addEventListener('click', close); hd.appendChild(x);
    sheet.appendChild(hd);
    var tb = el('div', 'ggfb-tabs'); tb.setAttribute('role', 'tablist');
    [['easy', 'えらんで送る'], ['chat', 'チャット'], ['mine', 'おくったもの']].forEach(function (d) {
      var b = el('button', 'ggfb-tab', d[1]); b.type = 'button'; b.setAttribute('role', 'tab');
      b.addEventListener('click', function () { blip('msg'); show(d[0]); });
      tabs[d[0]] = b; tb.appendChild(b);
    });
    sheet.appendChild(tb);
    bodyEl = el('div', 'ggfb-body'); sheet.appendChild(bodyEl);
    footEl = el('div', 'ggfb-ft'); sheet.appendChild(footEl);
    document.body.appendChild(back); document.body.appendChild(sheet);
    dragClose();
    show(tab || cur);
    requestAnimationFrame(function () { requestAnimationFrame(function () { back.classList.add('on'); sheet.classList.add('on'); }); });
    document.addEventListener('keydown', onKey, true);
    flushOutbox(); watchStatus(); fetchStatus();
  }
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
  function close() {
    if (!isOpen) return; isOpen = false;
    document.removeEventListener('keydown', onKey, true);
    var s = sheet, b = back; s.classList.remove('on'); b.classList.remove('on'); window.ggShut([s, b]);
    setTimeout(function () { s.remove(); b.remove(); }, 260);
    refreshDot(); fresh = {};
  }
  /* 上のつまみ・見出しを下へ引くと閉じる（指に1:1でついてくる） */
  function dragClose() {
    var y0 = null, dy = 0, t0 = 0;
    function down(e) { if (e.target.closest('.ggfb-x')) return; y0 = e.clientY; dy = 0; t0 = performance.now(); sheet.style.transition = 'none'; }
    function move(e) { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); var d = e.clientY - y0; sheet.style.transform = 'translateY(' + (d < 0 ? d * .2 : dy) + 'px)'; }
    function up() { if (y0 == null) return; y0 = null; sheet.style.transition = ''; var v = dy / Math.max(1, performance.now() - t0); sheet.style.transform = ''; if (dy > 120 || v > .6) close(); }
    [sheet.querySelector('.ggfb-grab'), sheet.querySelector('.ggfb-hd')].forEach(function (h) { h.style.touchAction = 'none'; h.addEventListener('pointerdown', function (e) { down(e); h.setPointerCapture && h.setPointerCapture(e.pointerId); }); h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up); });
  }
  function show(k) {
    cur = k;
    Object.keys(tabs).forEach(function (n) { tabs[n].setAttribute('aria-selected', String(n === k)); });
    var cnt = load().length; tabs.mine.textContent = 'おくったもの'; if (cnt) tabs.mine.appendChild(el('span', 'n', String(cnt)));
    bodyEl.textContent = ''; footEl.textContent = ''; footEl.style.display = '';
    var bar = sheet.querySelector('.ggfb-bar'); if (bar) bar.remove();
    if (k === 'easy') renderEasy(); else if (k === 'chat') renderChat(); else renderMine();
    bodyEl.scrollTop = k === 'chat' ? 1e6 : 0;
  }

  /* --- えらんで送る --- */
  function chipRow(list, sel, onPick) {
    var row = el('div', 'ggfb-chips');
    list.forEach(function (c) {
      var b = el('button', 'ggfb-chip', c.t || c); b.type = 'button';
      var key = c.k || c; b.setAttribute('aria-pressed', String(sel === key));
      b.addEventListener('click', function () { buzz(); blip('msg'); onPick(key === sel ? null : key); });
      row.appendChild(b);
    });
    return row;
  }
  function renderEasy() {
    bodyEl.appendChild(el('div', 'ggfb-lbl', 'どのゲーム？'));
    bodyEl.appendChild(chipRow(GAME_CHIPS, easy.game, function (k) { easy.game = k; keepText(); show('easy'); }));
    bodyEl.appendChild(el('div', 'ggfb-lbl', 'どんなこと？'));
    bodyEl.appendChild(chipRow(CATS, easy.cat, function (k) { easy.cat = k; keepText(); show('easy'); }));
    var l2 = el('div', 'ggfb-lbl', 'どこで？'); l2.appendChild(el('small', '', 'えらばなくてもOK')); bodyEl.appendChild(l2);
    bodyEl.appendChild(chipRow(WHERE, easy.where, function (k) { easy.where = k; keepText(); show('easy'); }));
    var l3 = el('div', 'ggfb-lbl', 'くわしく'); l3.appendChild(el('small', '', 'なくてもOK')); bodyEl.appendChild(l3);
    var ta = el('textarea', 'ggfb-ta'); ta.maxLength = MAXLEN; ta.value = easy.text;
    var cat = CATS.filter(function (c) { return c.k === easy.cat; })[0];
    ta.placeholder = cat ? cat.ph : 'あったこと・こうしてほしいことを自由に';
    bodyEl.appendChild(ta);
    var meta = el('div', 'ggfb-meta'); var where = el('span', '', easy.game ? 'ゲーム: ' + NAMES[easy.game] : 'ゲームをえらんでね'); var cnt = el('span', '', ta.value.length + ' / ' + MAXLEN); cnt.style.fontVariantNumeric = 'tabular-nums';
    meta.appendChild(where); meta.appendChild(cnt); bodyEl.appendChild(meta);
    bodyEl.appendChild(el('p', 'ggfb-note', '名前・住所・メールなど自分のことは書かないでね（書いても自動でけします）。送った内容は公開の場所で開発に使います。画面の大きさや端末の種類も一緒に届きます。'));
    var go = el('button', 'ggfb-go', 'おくる'); go.type = 'button';
    function upd() { easy.text = ta.value; cnt.textContent = ta.value.length + ' / ' + MAXLEN; go.disabled = !easy.game || !(easy.cat || ta.value.trim().length >= 2); }
    ta.addEventListener('input', upd); upd();
    go.addEventListener('click', function () {
      if (go.disabled) return;
      if (!canSend()) { toast('たくさん送ってくれてありがとう！ 少し時間をおいてね'); return; }
      var c = easy.cat || 'other';
      var hit = send(easy.game, c, easy.where || '', ta.value, []);
      easy = { game: easy.game, cat: null, where: null, text: '' };
      done(hit);
    });
    footEl.appendChild(go);
    function keepText() { easy.text = ta.value; }
  }
  function done(hit) {
    blip('ok'); buzz();
    bodyEl.textContent = ''; footEl.textContent = '';
    var d = el('div', 'ggfb-done'); var ok = el('div', 'ok'); svg(ok, 'ok'); d.appendChild(ok);
    d.appendChild(el('h3', '', 'とどけたよ！ ありがとう'));
    d.appendChild(el('p', '', '中身を読んで、なおせるものから順番に直していきます。進み具合は「おくったもの」で見られます。'));
    if (hit) { var p = el('p', '', 'メールアドレスや電話番号のような所は、けしてから送りました。'); p.style.marginTop = '10px'; p.style.fontSize = '13px'; d.appendChild(p); }
    var b0 = el('button', 'ggfb-go', 'もう1件おくる'); b0.type = 'button'; b0.style.marginTop = '22px'; b0.style.maxWidth = '320px'; b0.addEventListener('click', function () { show('easy'); }); d.appendChild(b0);
    var b = el('button', 'ggfb-sub', 'おくったものを見る'); b.type = 'button'; b.addEventListener('click', function () { show('mine'); }); d.appendChild(b);
    var b2 = el('button', 'ggfb-sub', 'ゲームにもどる'); b2.type = 'button'; b2.style.marginTop = '10px'; b2.addEventListener('click', close); d.appendChild(b2);
    bodyEl.appendChild(d); footEl.style.display = 'none';
    var cnt = load().length; tabs.mine.textContent = 'おくったもの'; tabs.mine.appendChild(el('span', 'n', String(cnt)));
  }

  /* --- チャット --- */
  function botSay(t, then) { chat.log.push({ who: 'bot', t: t, wait: 1 }); if (then) chat.log[chat.log.length - 1].qr = then; }
  function startChat() {
    chat = { step: 1, game: APP === 'portal' ? null : APP, cat: null, where: null, lines: [], log: [] };
    if (!chat.game) { chat.step = 0; botSay('こんにちは！ ゲームで気になったこと、なんでも教えてね。どのゲームのこと？', GAME_CHIPS.map(function (c) { return c.t; })); }
    else botSay('こんにちは！ ' + NAMES[chat.game] + 'で気になったこと、なんでも教えてね。どんなこと？', CATS.map(function (c) { return c.t; }).concat(['ほかのゲームのこと']));
  }
  function renderChat() {
    if (!chat.step) startChat();
    var box = el('div', 'ggfb-chat'); bodyEl.appendChild(box);
    chat.log.forEach(function (m, i) { box.appendChild(bubble(m, i === chat.log.length - 1)); });
    var bar = el('div', 'ggfb-bar');
    var inp = el('input', 'ggfb-in'); inp.type = 'text'; inp.maxLength = 300; inp.placeholder = 'メッセージを書く'; inp.setAttribute('enterkeyhint', 'send'); inp.setAttribute('aria-label', 'メッセージ');
    var sb = el('button', 'ggfb-snd'); sb.type = 'button'; sb.setAttribute('aria-label', '送信'); svg(sb, 'send');
    function upd() { sb.disabled = !inp.value.trim(); }
    inp.addEventListener('input', upd); upd();
    function sub() { var v = inp.value.trim(); if (!v) return; inp.value = ''; upd(); userSay(v); }
    sb.addEventListener('click', sub);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sub(); } });
    footEl.style.display = 'none';
    sheet.appendChild(bar); bar.appendChild(inp); bar.appendChild(sb);
  }
  function bubble(m, last) {
    if (m.who === 'me') return el('div', 'ggfb-b me', m.t);
    var wrap = el('div'); var row = el('div', 'ggfb-row'); var av = el('div', 'ggfb-av'); svg(av, 'bear'); row.appendChild(av);
    row.appendChild(el('div', 'ggfb-b bot', m.t)); wrap.appendChild(row);
    if (last && m.qr) {
      var qr = el('div', 'ggfb-qr');
      m.qr.forEach(function (q) { var b = el('button', 'ggfb-chip', q); b.type = 'button'; b.addEventListener('click', function () { buzz(); userSay(q, true); }); qr.appendChild(b); });
      wrap.appendChild(qr);
    }
    return wrap;
  }
  function redrawChat(typing) {
    var box = bodyEl.querySelector('.ggfb-chat'); if (!box) return;
    box.textContent = '';
    chat.log.forEach(function (m, i) { box.appendChild(bubble(m, !typing && i === chat.log.length - 1)); });
    if (typing) { var t = el('div', 'ggfb-typing'); t.appendChild(el('i')); t.appendChild(el('i')); t.appendChild(el('i')); box.appendChild(t); }
    bodyEl.scrollTop = 1e6;
  }
  function userSay(t, quick) {
    blip('msg');
    chat.log.push({ who: 'me', t: t });
    var catHit = CATS.filter(function (c) { return c.t === t; })[0];
    if (chat.step === 1 && quick && t === 'ほかのゲームのこと') { chat.step = 0; return reply('どのゲームのこと？', GAME_CHIPS.map(function (c) { return c.t; })); }
    if (chat.step === 0) {
      var g = GAME_CHIPS.filter(function (c) { return c.t === t; })[0];
      if (!g) { chat.game = chat.game || 'portal'; chat.lines.push(t); } else chat.game = g.k;
      chat.step = 1;
      return reply(NAMES[chat.game] === NAMES.portal ? 'どんなこと？' : NAMES[chat.game] + 'のことだね！ どんなこと？', CATS.map(function (c) { return c.t; }));
    }
    if (chat.step === 1) {
      if (catHit) chat.cat = catHit.k; else { chat.cat = 'other'; chat.lines.push(t); }
      chat.step = 2;
      reply('どこで起きたこと？', WHERE.concat(['わからない']));
    } else if (chat.step === 2) {
      if (WHERE.indexOf(t) >= 0) chat.where = t; else if (t !== 'わからない') chat.lines.push(t);
      chat.step = 3;
      var c = CATS.filter(function (x) { return x.k === chat.cat; })[0];
      reply(chat.cat === 'bug' ? 'どうなったか教えて！ どの操作をしたら、どうなった？' : chat.cat === 'like' ? 'うれしい！ どんな所が好き？' : 'もう少しくわしく教えて！' + (c ? '（' + c.ph + '）' : ''), ['これで送る']);
    } else if (chat.step === 3) {
      if (quick && t === 'これで送る') return finishChat();
      if (quick && t === 'もっと書く') return reply('どうぞ！', null);
      chat.lines.push(t);
      reply('ほかにもある？ なければ「これで送る」を押してね。', ['これで送る', 'もっと書く']);
    } else {
      chat.step = 1; chat.cat = null; chat.where = null; chat.lines = [];
      if (quick && t === 'ほかにも送る') { startChat(); return redrawChat(false); }
      if (!quick) { chat.log.pop(); return userSay(t); }
      reply('じゃあ、もう一度聞くね。どんなこと？', CATS.map(function (c) { return c.t; }));
    }
  }
  function reply(t, qr) {
    redrawChat(true);
    var me = chat;
    setTimeout(function () { if (me !== chat) return; botSay(t, qr); blip('msg'); redrawChat(false); var i = sheet && sheet.querySelector('.ggfb-in'); if (i && !qr) i.focus(); }, 520);
  }
  function finishChat() {
    if (!canSend()) { reply('たくさん送ってくれてありがとう！ 少し時間をおいてからまた教えてね。', null); return; }
    if (!chat.lines.length && chat.cat !== 'like' && chat.cat !== 'hard' && chat.cat !== 'easy') { reply('ひとことでいいので、くわしく書いてから送ってね！', null); return; }
    var hit = send(chat.game || APP, chat.cat || 'other', chat.where || '', chat.lines.join('\n'), chat.log.filter(function (m) { return m.who === 'me' && ['これで送る', 'もっと書く', 'ほかにも送る', 'ほかのゲームのこと'].indexOf(m.t) < 0; }).map(function (m) { return m.t; }));
    chat.step = 4;
    reply('とどけたよ！ ありがとう。' + (hit ? 'メールアドレスや電話番号のような所はけしておいたよ。' : '') + '\n進み具合は「おくったもの」で見られるよ。ほかにもあったら、また書いてね。', ['ほかにも送る']);
    setTimeout(function () { blip('ok'); buzz(); tabs.mine.textContent = 'おくったもの'; tabs.mine.appendChild(el('span', 'n', String(load().length))); }, 560);
  }

  /* --- おくったもの --- */
  /* 3つの段階（受付済み → 対応中 → 解決済み）を、いまどこかが一目で分かる線で見せる */
  var STEPS = ['受付済み', '対応中', '解決済み'];
  var ST = {
    wait: { t: '送信中', s: 0, d: 'まだ とどいていません。電波のよい所で ひらくと、もういちど送ります。' },
    sent: { t: 'とどいた', s: 0, d: 'とどきました。受付まで 少し まってね。' },
    open: { t: '受付済み', s: 1, d: '受け付けたよ。じゅんばんに 見ていくね。' },
    working: { t: '対応中', s: 2, d: 'いま なおしているよ。できたら ここで お知らせするね。' },
    review: { t: '対応中', s: 2, d: 'どう対応するか 相談しているよ。決まったら ここで お知らせするね。' },
    done: { t: '解決済み', s: 3, d: 'なおしたよ！ また あそんでみてね。' },
    answered: { t: '解決済み', s: 3, d: 'へんじをしたよ。' },
    skip: { t: '見送り', s: -1, d: '今回は 見送りにしたよ。ほかにもあったら、また 送ってね。' },
    closed: { t: '見送り', s: -1, d: '今回は 見送りにしたよ。ほかにもあったら、また 送ってね。' }
  };
  function steps(k) {
    var info = ST[k] || ST.open, row = el('div', 'ggfb-steps');
    row.setAttribute('role', 'img'); row.setAttribute('aria-label', '進み具合: ' + info.t);
    if (info.s < 0) { row.classList.add('off'); }
    STEPS.forEach(function (t, i) {
      var n = i + 1, s = el('div', 'ggfb-step' + (info.s >= n ? ' on' : '') + (info.s === n ? ' now' : ''));
      var dot = el('i'); if (info.s > n || (info.s === n && n === 3)) svg(dot, 'ok'); else dot.textContent = String(n);
      s.appendChild(dot); s.appendChild(el('span', '', t));
      row.appendChild(s);
      if (i < 2) row.appendChild(el('b', 'ggfb-bar2' + (info.s > n ? ' on' : '')));
    });
    return row;
  }
  var fresh = {};
  function renderMine() {
    var list = load().slice().reverse();
    if (!list.length) { bodyEl.appendChild(el('div', 'ggfb-empty', 'まだ送ったものはありません。\n気になったことがあったら、気軽に送ってね。')); bodyEl.lastChild.style.whiteSpace = 'pre-line'; footEl.style.display = 'none'; return; }
    list.forEach(function (it) {
      var k = it.st || (it.issue ? 'open' : it.sent ? 'sent' : 'wait'), info = ST[k] || ST.open;
      var nw = it.nw || fresh[it.id];
      var c = el('div', 'ggfb-item' + (nw ? ' nw' : '')); var top = el('div', 'top');
      top.appendChild(el('span', 'ggfb-st ' + k, info.t));
      var cat = CATS.filter(function (x) { return x.k === it.cat; })[0];
      top.appendChild(el('span', 'meta', (cat ? cat.t : '') + ' ・ ' + (NAMES[it.app] || it.app) + ' ・ ' + new Date(it.t).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })));
      if (nw) top.appendChild(el('span', 'new', 'NEW'));
      c.appendChild(top);
      c.appendChild(el('div', 'txt', it.text || '（くわしい内容なし）'));
      c.appendChild(steps(k));
      /* 解決済み・見送りは必ずへんじを出す（開発のへんじがまだなら決まり文句） */
      var r = el('div', 'ggfb-reply' + (info.s === 3 ? ' fin' : info.s < 0 ? ' skip' : ''));
      var who = el('b', '', it.reply ? '開発からのへんじ' : info.s === 3 || info.s < 0 ? '開発からのへんじ' : 'いまの ようす');
      r.appendChild(who); r.appendChild(document.createTextNode(it.reply || info.d));
      c.appendChild(r);
      bodyEl.appendChild(c);
    });
    footEl.style.display = 'none';
    refreshDot();
  }
  function refresh() { if (isOpen && cur === 'mine') show('mine'); refreshDot(); }
  function refreshDot() {
    if (!fab) return;
    var news = load().filter(function (it) { return it.nw; }).length;
    var d = fab.querySelector('.dot'); if (news && !d) fab.appendChild(el('i', 'dot')); if (!news && d) d.remove();
    fab.setAttribute('aria-label', 'ご意見・不具合をおくる' + (news ? '（お知らせ ' + news + '件）' : ''));
    /* 見たらお知らせを消す（見ている間の表示の「NEW」は次に開くまで残す） */
    if (isOpen && cur === 'mine' && news) { var l = load(); l.forEach(function (x) { if (x.nw) fresh[x.id] = 1; x.nw = 0; }); save(l); var d2 = fab.querySelector('.dot'); if (d2) d2.remove(); }
  }
  ackCbs.push(function () { refresh(); fetchStatus(true); });
  /* 古い版で保存した「へんじ未読」もお知らせにする */
  (function () { var l = load(), ch = false; l.forEach(function (x) { if (x.reply && !x.seen && x.nw == null) { x.nw = 1; ch = true; } }); if (ch) save(l); })();

  /* ---------- トップ画面の間だけボタンを出す ---------- */
  function visible(e) {
    if (!e || !e.isConnected) return false;
    if (e.hidden || e.getAttribute('aria-hidden') === 'true') return false;
    for (var n = e; n && n.nodeType === 1; n = n.parentElement) { var cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < .15) return false; }
    var r = e.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }
  var lastAt = {};
  function tick() {
    if (!fab) return;
    var home = document.getElementById(HOME[APP] || 'home'), on = APP === 'portal' || visible(home);
    if (on && APP !== 'portal' && window.ggCovered && window.ggCovered(home, fab, lastAt)) on = false;  // ゲームの札が上に開いている間は、札の字にかぶるのでかくす
    if (fab.hidden === on) fab.hidden = !on;
  }

  function init() {
    build(); tick(); setInterval(tick, 400);
    document.addEventListener('click', function () { setTimeout(tick, 30); setTimeout(tick, 250); }, true);
    setTimeout(function () { flushOutbox(); watchStatus(); fetchStatus(); }, 4000);
    /* 開いたままでも30分ごとに見直す */
    setInterval(function () { if (!document.hidden) fetchStatus(); }, 30 * 60e3);
    window.ggFeedback = { open: open, close: close, items: load, _mask: mask };
    if (Q.get('fb') === '1') setTimeout(function () { open(Q.get('fbtab') || undefined); }, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
