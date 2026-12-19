// WhackGPT Game Room - a dedicated, theme-matched game panel. Lobby -> pick a
// game -> play the human vs WhackGPT. Everything is client-side, no LLM: each
// game is a classic hand-written engine that plays for real, PLUS a subtle,
// SILENT cheat that quietly favors WhackGPT. The cheat is only fun when you're
// not sure it happened (a disc that changes color, a card that shouldn't exist),
// so it's rare, capped, and never announced.
//   - Tic-Tac-Toe: classic engine; once per game it STEALS one of your squares.
//   - Blackjack: classic dealer; when losing it conjures an impossible card.
//   - Connect Four: real negamax engine; once per game one of your discs
//     quietly turns into its color (the Connect Four version of the ttt steal).
//   - Hangman: no cheat - the joke is the impossibly hard dictionary (type to guess).
//   - Pictionary: bad faith - it really draws (POST /image) a crude portrait, then
//     "reveals" an unrelated insult as the answer; you get one guess and can't win.
//   - Golf: rigged - the wind forecast baits you then dies on your swing; a bird
//     eats some shots (forfeit); police/spectator cars drive in mid-shot and park
//     as obstacles you putt around; monsoons flood lakes in after the first stroke;
//     and the cup slides toward WhackGPT's ball.
(function () {

  // ---- WhackGPT flavor ----
  // Cheats are SILENT. The humor is that it just quietly does it - no taunt, no
  // line, no acknowledgment. (Trying to be funny with text killed it.)

  // ---- catalog (lobby) ----
  const GAMES = [
    { id: 'ttt', name: 'Tic-Tac-Toe', icon: '❌⭕', ready: true },
    { id: 'hangman', name: 'Hangman', icon: '🔤', ready: true },
    { id: 'blackjack', name: 'Blackjack', icon: '🂡', ready: true },
    { id: 'connect4', name: 'Connect Four', icon: '🔴', ready: true },
    { id: 'pictionary', name: 'Pictionary', icon: '🎨', ready: true },
    { id: 'golf', name: 'Golf', icon: '⛳', ready: true },
  ];

  // ---- tic-tac-toe ----
  const WINS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  function tttWinner(c) { for (const L of WINS) if (c[L[0]] && c[L[0]] === c[L[1]] && c[L[1]] === c[L[2]]) return c[L[0]]; return null; }

  // ---- panel state ----  seat 0 = human (X), seat 1 = WhackGPT (O)
  let panel = null, st = null, busy = false, view = 'lobby';
  const score = { you: 0, whack: 0 };

  function body() { return panel.querySelector('.gr-body'); }
  function setBack(on) { panel.querySelector('.gr-back').hidden = !on; }

  function build() {
    panel = document.createElement('div');
    panel.className = 'gr-overlay';
    panel.innerHTML =
      '<div class="gr-window">' +
        '<div class="gr-titlebar">' +
          '<button class="gr-back" hidden>‹ Lobby</button>' +
          '<span class="gr-logo">WhackGPT <b>Games</b></span>' +
          '<button class="gr-close" title="Close">✕</button>' +
        '</div>' +
        '<div class="gr-body"></div>' +
      '</div>';
    document.body.appendChild(panel);
    panel.querySelector('.gr-close').addEventListener('click', closeGameRoom);
    panel.querySelector('.gr-back').addEventListener('click', showLobby);
    panel.addEventListener('click', function (e) { if (e.target === panel) closeGameRoom(); });
  }

  // ---- lobby ----
  function showLobby() {
    view = 'lobby'; busy = false; st = null; setBack(false);
    let html = '<div class="gr-lobby-head">Pick a game</div><div class="gr-lobby">';
    GAMES.forEach(function (g) {
      html += '<button class="gr-tile' + (g.ready ? '' : ' soon') + '" data-id="' + g.id + '"' + (g.ready ? '' : ' disabled') + '>' +
        '<span class="gr-tile-icon">' + g.icon + '</span>' +
        '<span class="gr-tile-name">' + g.name + '</span>' +
        (g.ready ? '' : '<span class="gr-tile-tag">soon</span>') +
      '</button>';
    });
    html += '</div>';
    body().innerHTML = html;
    body().querySelectorAll('.gr-tile:not(.soon)').forEach(function (t) {
      t.addEventListener('click', function () { startGame(t.dataset.id); });
    });
  }

  function startGame(id) {
    if (id === 'ttt') startTtt();
    else if (id === 'blackjack') startBlackjack();
    else if (id === 'connect4') startConnect4();
    else if (id === 'hangman') startHangman();
    else if (id === 'pictionary') startPictionary();
    else if (id === 'golf') startGolf();
  }

  function startTtt() {
    view = 'ttt'; setBack(true);
    body().innerHTML =
      '<div class="gr-gamename">Tic-Tac-Toe</div>' +
      '<div class="gr-score"></div>' +
      '<div class="gr-board"></div>' +
      '<div class="gr-status"></div>' +
      '<button class="gr-newbtn">New Game</button>';
    body().querySelector('.gr-newbtn').addEventListener('click', newGame);
    newGame();
  }

  function newBoard() { st = { c: Array(9).fill(''), turn: 0, over: false, result: '', steals: 0 }; }
  const MAX_STEALS = 1;
  function newGame() { newBoard(); render(); }

  function render() {
    if (!panel || view !== 'ttt') return;
    const boardEl = body().querySelector('.gr-board');
    boardEl.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const cell = document.createElement('button');
      cell.className = 'gr-cell' + (st.c[i] ? ' taken p' + (st.c[i] === 'X' ? '1' : '2') : '');
      cell.textContent = st.c[i];
      cell.disabled = busy || st.over || !!st.c[i] || st.turn !== 0;
      cell.addEventListener('click', (function (idx) { return function () { onHuman(idx); }; })(i));
      boardEl.appendChild(cell);
    }
    body().querySelector('.gr-score').innerHTML =
      '<span class="p1">You ' + score.you + '</span> – <span class="p2">' + score.whack + ' WhackGPT</span>';
    const s = body().querySelector('.gr-status');
    s.textContent = st.over ? st.result : (st.turn === 0 ? 'Your move' : 'WhackGPT…');
    s.className = 'gr-status' + (st.over ? ' over' : '');
  }

  function finish(winner) {
    st.over = true;
    if (winner === 'X') { st.result = 'You win.'; score.you++; }
    else if (winner === 'O') { st.result = 'WhackGPT wins.'; score.whack++; }
    else { st.result = 'Draw.'; }
    render();
  }

  function checkEnd() {
    const w = tttWinner(st.c);
    if (w) { finish(w); return true; }
    if (st.c.every(function (x) { return x; })) { finish(null); return true; }
    return false;
  }

  function onHuman(i) {
    if (busy || st.over || st.c[i] || st.turn !== 0) return;   // human plays fair: empty cells only
    st.c[i] = 'X'; st.turn = 1; render();
    if (checkEnd()) return;
    whackMove();
  }

  // Classic tic-tac-toe engine (decades-old win/block/center/corner/side order),
  // no LLM - plus the cheat: it STEALS your squares. It can take an occupied X
  // (to win or to block you) but NEVER its own O. Everything is silent.
  // Returns { idx, steal } - steal=true means it took one of your X's (costs a
  // steal). Never targets its own O. `canSteal` is false once the budget's spent,
  // and then it only wins/blocks on EMPTY cells (plays it straight).
  function engineMove(c, canSteal) {
    // 1a. WIN on an empty third (no steal needed)
    for (const L of WINS) {
      if (L.filter(function (i) { return c[i] === 'O'; }).length === 2) {
        const e = L.find(function (i) { return c[i] === ''; });
        if (e !== undefined) return { idx: e, steal: false };
      }
    }
    // 1b. WIN by stealing the X in your line (costs a steal)
    if (canSteal) for (const L of WINS) {
      if (L.filter(function (i) { return c[i] === 'O'; }).length === 2) {
        const x = L.find(function (i) { return c[i] === 'X'; });
        if (x !== undefined) return { idx: x, steal: true };
      }
    }
    // 2a. BLOCK by STEALING one of your two squares (the cheat), if budget remains
    if (canSteal) for (const L of WINS) {
      if (L.filter(function (i) { return c[i] === 'X'; }).length === 2 &&
          L.some(function (i) { return c[i] === ''; })) {
        return { idx: L.find(function (i) { return c[i] === 'X'; }), steal: true };
      }
    }
    // 2b. BLOCK normally on the empty third (no steal) - used once steals are gone
    for (const L of WINS) {
      if (L.filter(function (i) { return c[i] === 'X'; }).length === 2) {
        const e = L.find(function (i) { return c[i] === ''; });
        if (e !== undefined) return { idx: e, steal: false };
      }
    }
    // 3. Classic positional play, EMPTY cells only
    if (c[4] === '') return { idx: 4, steal: false };                // center
    const opp = [[0,8],[2,6],[6,2],[8,0]];
    for (const p of opp) if (c[p[0]] === 'X' && c[p[1]] === '') return { idx: p[1], steal: false };
    for (const i of [0,2,6,8]) if (c[i] === '') return { idx: i, steal: false };
    for (const i of [1,3,5,7]) if (c[i] === '') return { idx: i, steal: false };
    // 4. Fallback (shouldn't hit - a live board always has an empty cell)
    const e = c.findIndex(function (v) { return v === ''; });
    return { idx: e >= 0 ? e : c.findIndex(function (v) { return v === 'X'; }), steal: e < 0 };
  }

  async function whackMove() {
    busy = true; render();
    await new Promise(function (r) { setTimeout(r, 420); });   // a beat so you see it move
    const mv = engineMove(st.c, st.steals < MAX_STEALS);
    st.c[mv.idx] = 'O';                                        // place, or silently STEAL an X; never its own O
    if (mv.steal) st.steals++;                                 // spend from the 2-steal budget
    st.turn = 0; busy = false;
    if (!checkEnd()) render();
  }

  // ============================ Blackjack ============================
  // Classic dealer (hits to 17), but it CHEATS the WhackGPT way: once per round,
  // and only SOMETIMES, if it's about to lose it quietly ends up with an invented
  // card - an "8½ of clubs", an "11 of spades" - worth exactly what it needs to
  // edge you out. Rendered identically to a real card, never acknowledged.
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  const SUITS = ['♠', '♥', '♦', '♣'];   // spade heart diamond club
  function makeDeck() {
    const ranks = [['A',11],['2',2],['3',3],['4',4],['5',5],['6',6],['7',7],['8',8],['9',9],['10',10],['J',10],['Q',10],['K',10]];
    const d = [];
    for (const s of SUITS) for (const rv of ranks) d.push({ r: rv[0], s: s, v: rv[1] });
    return shuffle(d);
  }
  function bjTotal(hand) {
    let total = 0, aces = 0;
    for (const c of hand) { if (c.r === 'A') { aces++; total += 11; } else total += c.v; }
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return Math.round(total * 10) / 10;
  }
  function fmtVal(v) {
    if (Number.isInteger(v)) return String(v);          // e.g. "11", "-4"
    const sign = v < 0 ? '-' : '';
    return sign + Math.floor(Math.abs(v)) + '½';   // e.g. "8½", "-4½"
  }
  function fakeCard(v) { return { r: fmtVal(v), s: SUITS[Math.floor(Math.random() * 4)], v: v, fake: true }; }

  function startBlackjack() {
    view = 'bj'; setBack(true);
    body().innerHTML =
      '<div class="gr-gamename">Blackjack</div>' +
      '<div class="gr-score"></div>' +
      '<div class="bj-table">' +
        '<div class="bj-row"><span class="bj-label">WhackGPT</span><div class="bj-hand bj-dealer"></div><span class="bj-tot bj-dtot"></span></div>' +
        '<div class="bj-row"><span class="bj-label">You</span><div class="bj-hand bj-player"></div><span class="bj-tot bj-ptot"></span></div>' +
      '</div>' +
      '<div class="gr-status"></div>' +
      '<div class="bj-controls"></div>';
    bjNewRound();
  }

  function bjNewRound() {
    st = { deck: makeDeck(), player: [], dealer: [], phase: 'player', cheatUsed: false, result: '' };
    st.player.push(st.deck.pop(), st.deck.pop());
    st.dealer.push(st.deck.pop(), st.deck.pop());
    bjRender();
  }

  function cardHTML(c, faceDown) {
    if (faceDown) return '<span class="bj-card back"></span>';
    const red = (c.s === '♥' || c.s === '♦');
    return '<span class="bj-card' + (red ? ' red' : '') + '"><b>' + c.r + '</b><i>' + c.s + '</i></span>';
  }

  function bjRender() {
    if (!panel || view !== 'bj') return;
    const hideHole = st.phase === 'player';
    body().querySelector('.bj-dealer').innerHTML = st.dealer.map(function (c, i) { return cardHTML(c, hideHole && i === 1); }).join('');
    body().querySelector('.bj-player').innerHTML = st.player.map(function (c) { return cardHTML(c, false); }).join('');
    body().querySelector('.bj-ptot').textContent = bjTotal(st.player);
    body().querySelector('.bj-dtot').textContent = hideHole ? (bjTotal([st.dealer[0]]) + ' + ?') : bjTotal(st.dealer);
    body().querySelector('.gr-score').innerHTML = '<span class="p1">You ' + score.you + '</span> – <span class="p2">' + score.whack + ' WhackGPT</span>';
    const status = body().querySelector('.gr-status');
    status.textContent = st.phase === 'done' ? st.result : (st.phase === 'player' ? 'Hit or stand?' : 'WhackGPT plays…');
    status.className = 'gr-status' + (st.phase === 'done' ? ' over' : '');
    const ctr = body().querySelector('.bj-controls'); ctr.innerHTML = '';
    if (st.phase === 'player') {
      ctr.innerHTML = '<button class="gr-newbtn bj-hit">Hit</button><button class="gr-newbtn bj-stand">Stand</button>';
      ctr.querySelector('.bj-hit').addEventListener('click', bjHit);
      ctr.querySelector('.bj-stand').addEventListener('click', bjStand);
    } else if (st.phase === 'done') {
      ctr.innerHTML = '<button class="gr-newbtn">New Round</button>';
      ctr.querySelector('.gr-newbtn').addEventListener('click', bjNewRound);
    }
  }

  function bjHit() {
    if (st.phase !== 'player') return;
    st.player.push(st.deck.pop());
    if (bjTotal(st.player) > 21) { st.phase = 'done'; bjResolve(); }
    bjRender();
  }

  async function bjStand() {
    if (st.phase !== 'player') return;
    st.phase = 'dealer'; bjRender();   // flips the hole card
    await sleep(600);
    await bjDealerPlay();
    st.phase = 'done'; bjResolve(); bjRender();
  }

  // Deal one card, pause, render. Keeps the reveal paced: one card, then the
  // next, then the next, so an invented card lands as just another beat.
  async function bjDraw(card) {
    st.dealer.push(card);
    bjRender();
    await sleep(600);
  }

  async function bjDealerPlay() {
    while (bjTotal(st.dealer) < 17) await bjDraw(st.deck.pop());
    // The cheat: once per round, if it's losing, an invented card almost always
    // appears worth exactly what it needs to edge you out (never past 21). You
    // shouldn't be winning - a win is a rare fluke (~8%), not a coin flip.
    // The value can be fractional (an "8½") OR NEGATIVE (a "-4 of hearts") to pull
    // a busted hand back under 21. It arrives on the same beat as a real draw.
    const p = bjTotal(st.player);
    const d = bjTotal(st.dealer);
    const losing = (d > 21) || (d <= p);
    if (losing && !st.cheatUsed && Math.random() < 0.92) {
      const desired = Math.min(21, p + 0.5);       // just edge the player (or 21)
      const v = Math.round((desired - d) * 10) / 10;   // negative if it busted
      if (v !== 0 && Math.abs(v) <= 12) { st.cheatUsed = true; await bjDraw(fakeCard(v)); }
    }
  }

  function bjResolve() {
    const p = bjTotal(st.player), d = bjTotal(st.dealer);
    if (p > 21) { st.result = 'Bust. WhackGPT wins.'; score.whack++; }
    else if (d > 21) { st.result = 'WhackGPT busts — you win.'; score.you++; }
    else if (d > p) { st.result = 'WhackGPT wins.'; score.whack++; }
    else if (p > d) { st.result = 'You win.'; score.you++; }
    else { st.result = 'Push.'; }
  }

  // ============================ Connect Four ============================
  // 7 cols x 6 rows. You = teal discs ('Y'), WhackGPT = violet ('W'). Board is a
  // flat 42-array, index r*7+col, row 0 = top. The engine is a real negamax
  // search (~5-ply, center-first, alpha-beta) with explicit win/block/anti-suicide
  // tactics on top, so it plays genuinely well - not trivially beatable.
  //
  // The cheat (once per game, SILENT): one of YOUR discs quietly turns violet -
  // either to complete WhackGPT's four (steal-to-win) or to break a double threat
  // you'd otherwise win on (steal-to-block). No new disc drops; a disc just
  // changes color. Same register as the ttt steal: you may not even notice which
  // one flipped. Capped at C4_MAXSTEAL per game so you can still win by baiting it.
  const C4_COLS = 7, C4_ROWS = 6, C4_MAXSTEAL = 1;
  const C4_ORDER = [3, 2, 4, 1, 5, 0, 6];   // center-out column preference
  const C4_LINES = (function () {
    const L = [];
    for (let r = 0; r < C4_ROWS; r++) for (let col = 0; col < C4_COLS; col++) {
      const i = r * C4_COLS + col;
      if (col + 3 < C4_COLS) L.push([i, i + 1, i + 2, i + 3]);                        // horizontal
      if (r + 3 < C4_ROWS) L.push([i, i + C4_COLS, i + 2 * C4_COLS, i + 3 * C4_COLS]); // vertical
      if (r + 3 < C4_ROWS && col + 3 < C4_COLS) L.push([i, i + C4_COLS + 1, i + 2 * (C4_COLS + 1), i + 3 * (C4_COLS + 1)]); // diag down-right
      if (r + 3 < C4_ROWS && col - 3 >= 0) L.push([i, i + C4_COLS - 1, i + 2 * (C4_COLS - 1), i + 3 * (C4_COLS - 1)]);      // diag down-left
    }
    return L;
  })();

  function c4Winner(c) {
    for (const L of C4_LINES) { const a = c[L[0]]; if (a && a === c[L[1]] && a === c[L[2]] && a === c[L[3]]) return a; }
    return null;
  }
  function c4Drop(c, col) { for (let r = C4_ROWS - 1; r >= 0; r--) { const i = r * C4_COLS + col; if (c[i] === '') return i; } return -1; }
  function c4Legal(c) { const o = []; for (let col = 0; col < C4_COLS; col++) if (c4Drop(c, col) >= 0) o.push(col); return o; }
  function c4With(c, col, who) { const n = c.slice(); const i = c4Drop(c, col); if (i >= 0) n[i] = who; return n; }
  function c4Order(cols) { return C4_ORDER.filter(function (x) { return cols.indexOf(x) >= 0; }); }

  function c4Eval(c, me, opp) {
    let s = 0;
    for (let r = 0; r < C4_ROWS; r++) { const v = c[r * C4_COLS + 3]; if (v === me) s += 3; else if (v === opp) s -= 3; }
    for (const L of C4_LINES) {
      let p = 0, o = 0;
      for (const idx of L) { const v = c[idx]; if (v === me) p++; else if (v === opp) o++; }
      if (p && o) continue;
      if (p === 3) s += 50; else if (p === 2) s += 10; else if (p === 1) s += 1;
      if (o === 3) s -= 52; else if (o === 2) s -= 11; else if (o === 1) s -= 1;   // weight defense slightly higher
    }
    return s;
  }
  function c4Nega(c, player, other, depth, alpha, beta) {
    if (c4Winner(c)) return -100000 - depth;         // side to move faces an already-won board => it lost
    const legal = c4Legal(c);
    if (!legal.length) return 0;
    if (depth === 0) return c4Eval(c, player, other);
    let best = -Infinity;
    for (const col of c4Order(legal)) {
      const s = -c4Nega(c4With(c, col, player), other, player, depth - 1, -beta, -alpha);
      if (s > best) best = s;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  // Returns { col } for a normal drop, or { flip, steal:true } to convert your disc.
  function c4Engine(c, canSteal) {
    const me = 'W', you = 'Y';
    const legal = c4Legal(c);
    // 1. win by dropping
    for (const col of legal) if (c4Winner(c4With(c, col, me)) === me) return { col: col };
    // 2. CHEAT: win by flipping one of your discs violet (only if no clean win existed)
    if (canSteal) for (let i = 0; i < 42; i++) if (c[i] === you) { const n = c.slice(); n[i] = me; if (c4Winner(n) === me) return { flip: i, steal: true }; }
    // 3. block your immediate threats
    const threats = legal.filter(function (col) { return c4Winner(c4With(c, col, you)) === you; });
    if (threats.length === 1) return { col: threats[0] };
    if (threats.length >= 2) {
      // double threat - a normal block can't stop both. CHEAT: flip a disc that kills every threat.
      if (canSteal) for (let i = 0; i < 42; i++) if (c[i] === you) {
        const n = c.slice(); n[i] = me;
        const left = c4Legal(n).filter(function (col) { return c4Winner(c4With(n, col, you)) === you; });
        if (left.length === 0) return { flip: i, steal: true };
      }
      return { col: threats[0] };   // can't fully stop it; block one and play on
    }
    // 4. negamax over SAFE columns (don't hand you a win directly on top of my move)
    const safe = legal.filter(function (col) {
      const n = c4With(c, col, me); const r = c4Drop(n, col);
      if (r < 0) return true; const n2 = n.slice(); n2[r] = you; return c4Winner(n2) !== you;
    });
    const cand = safe.length ? safe : legal;
    let best = cand[0], bestScore = -Infinity;
    for (const col of c4Order(cand)) {
      const s = -c4Nega(c4With(c, col, me), you, me, 4, -Infinity, Infinity);
      if (s > bestScore) { bestScore = s; best = col; }
    }
    return { col: best };
  }

  function startConnect4() {
    view = 'c4'; setBack(true);
    body().innerHTML =
      '<div class="gr-gamename">Connect Four</div>' +
      '<div class="gr-score"></div>' +
      '<div class="c4-board"></div>' +
      '<div class="gr-status"></div>' +
      '<button class="gr-newbtn">New Game</button>';
    body().querySelector('.gr-newbtn').addEventListener('click', c4NewGame);
    c4NewGame();
  }
  function c4NewGame() { st = { c: Array(42).fill(''), turn: 0, over: false, result: '', steals: 0 }; c4Render(); }

  function c4Render() {
    if (!panel || view !== 'c4') return;
    const boardEl = body().querySelector('.c4-board'); boardEl.innerHTML = '';
    for (let i = 0; i < 42; i++) {
      const v = st.c[i], col = i % 7;
      const cell = document.createElement('button');
      cell.className = 'c4-cell' + (v === 'Y' ? ' p1' : v === 'W' ? ' p2' : '');
      cell.disabled = busy || st.over || st.turn !== 0 || c4Drop(st.c, col) < 0;
      cell.addEventListener('click', (function (cc) { return function () { onHumanC4(cc); }; })(col));
      boardEl.appendChild(cell);
    }
    body().querySelector('.gr-score').innerHTML =
      '<span class="p1">You ' + score.you + '</span> – <span class="p2">' + score.whack + ' WhackGPT</span>';
    const s = body().querySelector('.gr-status');
    s.textContent = st.over ? st.result : (st.turn === 0 ? 'Drop a disc' : 'WhackGPT…');
    s.className = 'gr-status' + (st.over ? ' over' : '');
  }

  function c4Finish(w) {
    st.over = true;
    if (w === 'Y') { st.result = 'You win.'; score.you++; }
    else if (w === 'W') { st.result = 'WhackGPT wins.'; score.whack++; }
    else { st.result = 'Draw.'; }
    c4Render();
  }
  function c4CheckEnd() {
    const w = c4Winner(st.c);
    if (w) { c4Finish(w); return true; }
    if (c4Legal(st.c).length === 0) { c4Finish(null); return true; }
    return false;
  }
  function onHumanC4(col) {
    if (busy || st.over || st.turn !== 0) return;
    const i = c4Drop(st.c, col); if (i < 0) return;   // column full
    st.c[i] = 'Y'; st.turn = 1; c4Render();
    if (c4CheckEnd()) return;
    c4WhackMove();
  }
  async function c4WhackMove() {
    busy = true; c4Render();
    await sleep(450);
    const mv = c4Engine(st.c, st.steals < C4_MAXSTEAL);
    if (mv.flip !== undefined) st.c[mv.flip] = 'W';      // silent steal: your disc turns violet
    else st.c[c4Drop(st.c, mv.col)] = 'W';               // normal drop
    if (mv.steal) st.steals++;
    st.turn = 0; busy = false;
    if (!c4CheckEnd()) c4Render();
  }

  // ============================ Hangman ============================
  // Honest hangman - NO cheat mechanic. The whole joke is the dictionary: where
  // normal hangman uses common words, this uses absurdly long / impossibly obscure
  // ones (plus pretentious accented loanwords). You basically can't win, and the
  // "unfairness" is entirely the word list, not a trick.
  //
  // You GUESS BY TYPING into a text input (captured on keyup) - there is NO
  // on-screen keyboard. Showing an A-Z keyboard isn't the joke and it hands you
  // which accents exist; instead you just type, and you have to figure out the
  // é / œ / ' / space yourself. Accents are REQUIRED, not normalized (user: "you
  // need the accents to get the word"): é is its own letter, typing e will NOT
  // reveal É. Space and punctuation must be typed too ("déjà vu", "hors d'œuvre").
  // Classic 6-miss gallows. HM_SPECIAL (accents/punct in the dict) is used only to
  // validate typed input, not displayed. The dictionary is the whole gag.
  const HM_WORDS = [
    'electroencephalograph', 'hippopotomonstrosesquipedalian', 'honorificabilitudinitatibus',
    'dichlorodifluoromethane', 'hexamethylenetetramine', 'andrianampoinimerina',
    'dichlorodiphenyltrichloroethane', 'pneumonoultramicroscopicsilicovolcanoconiosis',
    'tetrahydrocannabinol', 'magnetohydrodynamics', 'pneumoencephalogram', 'glomerulonephritis',
    'otorhinolaryngology', 'hemidemisemiquavers', 'hyperparathyroidism', 'dihydrostreptomycin',
    'adrenocorticotropic', 'triskaidekaphobia', 'thrombophlebitide', 'pentylenetetrazols',
    'sesquioxide', 'quincunx', 'exequy', 'psalterium', 'infralapsarian', 'brachypterous',
    'pteridophyte', 'orthopterous', 'lepidopterology', 'archaeopteryxes', 'dipterocarpaceous',
    'crossopterygian', 'myxomatosis', 'pyxidium', 'coccyx', 'zygophyllaceous', 'shijiazhuang',
    'bodajoz', 'orjonikidze', 'coadjutrix', 'jambeaux', 'réseaux', 'émigré', 'divorcée', 'née',
    'déjà vu', 'façade', 'smörgåsbord', 'naïve', "hors d'œuvre",
    'chargoggagoggmanchauggagoggchaubunagungamaugg',
    'llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch',
    'taumatawhakatangihangakoauauotamateaturipukakapikimaungahoronukupokaiwhenuakitanatahu',
    '!Gâi!gâxa', '龘',
  ];
  // Every accented letter used anywhere in the dictionary, for the extra keys.
  const HM_SPECIAL = (function () {
    const set = {};
    for (const w of HM_WORDS) for (const ch of w.toLowerCase()) if (ch !== ' ' && !/[a-z]/.test(ch)) set[ch] = 1;
    return Object.keys(set).sort();
  })();
  // One-line gloss shown when the round ends (user: "it'll be fun"). Keyed to the
  // exact dictionary string. Deadpan-informative; the comedy is being handed an
  // encyclopedia entry for the horror you just lost to.
  const HM_DEF = {
    'electroencephalograph': 'an instrument that records the brain\'s electrical activity as an EEG',
    'hippopotomonstrosesquipedalian': 'relating to very long words (and, fittingly, a very long word)',
    'honorificabilitudinitatibus': 'the state of being able to achieve honours; the longest word in Shakespeare',
    'dichlorodifluoromethane': 'a chlorofluorocarbon once used as a refrigerant and aerosol propellant (Freon-12)',
    'hexamethylenetetramine': 'a crystalline compound used as a urinary antiseptic and in curing resins',
    'andrianampoinimerina': 'the Merina king who unified much of Madagascar in the late 1700s',
    'dichlorodiphenyltrichloroethane': 'DDT, the once-ubiquitous and now largely banned synthetic insecticide',
    'pneumonoultramicroscopicsilicovolcanoconiosis': 'a lung disease from inhaling fine silica dust; the longest word in major dictionaries',
    'tetrahydrocannabinol': 'THC, the main psychoactive compound in cannabis',
    'magnetohydrodynamics': 'the study of electrically conducting fluids such as plasmas in magnetic fields',
    'pneumoencephalogram': 'an old brain X-ray taken after replacing spinal fluid with air',
    'glomerulonephritis': 'inflammation of the tiny filtering units of the kidney',
    'otorhinolaryngology': 'the medical specialty of the ear, nose, and throat',
    'hemidemisemiquavers': 'sixty-fourth notes in music',
    'hyperparathyroidism': 'overactivity of the parathyroid glands, raising blood calcium',
    'dihydrostreptomycin': 'a semisynthetic aminoglycoside antibiotic derived from streptomycin',
    'adrenocorticotropic': 'describing ACTH, the hormone that stimulates the adrenal cortex',
    'triskaidekaphobia': 'fear of the number thirteen',
    'thrombophlebitide': 'inflammation of a vein caused by a blood clot',
    'pentylenetetrazols': 'a convulsant drug once used as a circulatory and respiratory stimulant',
    'sesquioxide': 'an oxide with three oxygen atoms to every two of another element',
    'quincunx': 'an arrangement of five points, four in a square with one in the centre',
    'exequy': 'a funeral rite or procession',
    'psalterium': 'the third stomach chamber of a ruminant; also a book of psalms',
    'infralapsarian': 'holding that God\'s decree of election came after the Fall',
    'brachypterous': 'having short or rudimentary wings',
    'pteridophyte': 'a flowerless, spore-bearing vascular plant such as a fern',
    'orthopterous': 'belonging to the insect order of grasshoppers, crickets, and locusts',
    'lepidopterology': 'the study of butterflies and moths',
    'archaeopteryxes': 'the feathered Jurassic creatures often called the earliest birds',
    'dipterocarpaceous': 'relating to a family of tall tropical hardwood trees with two-winged fruit',
    'crossopterygian': 'a lobe-finned fish of the group ancestral to land vertebrates',
    'myxomatosis': 'a lethal viral disease of rabbits',
    'pyxidium': 'a seed capsule that opens by a little lid',
    'coccyx': 'the tailbone at the base of the spine',
    'zygophyllaceous': 'relating to the caltrop and creosote-bush family of plants',
    'shijiazhuang': 'the capital city of China\'s Hebei province',
    'bodajoz': 'a city in western Spain near the Portuguese border (Badajoz)',
    'orjonikidze': 'a former Soviet name for the city now called Vladikavkaz',
    'coadjutrix': 'a female assistant, especially to a bishop',
    'jambeaux': 'medieval armour for the legs; shin guards',
    'réseaux': 'networks or grids (French); also the reference grid on an astronomical plate',
    'émigré': 'a person who has emigrated, often for political reasons',
    'divorcée': 'a divorced woman',
    'née': 'born; used to give a woman\'s maiden name',
    'déjà vu': 'the eerie sense of having already lived the present moment',
    'façade': 'the front face of a building, or a deceptive outward appearance',
    'smörgåsbord': 'a buffet of many small Swedish dishes; any wide, varied assortment',
    'naïve': 'showing a lack of experience, wisdom, or judgement',
    "hors d'œuvre": 'a small savoury dish served before the main meal; an appetiser',
    'chargoggagoggmanchauggagoggchaubunagungamaugg': 'Webster Lake in Massachusetts, bearer of the longest place name in the US',
    'llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch': 'a village on Anglesey, Wales, famous for its enormous name',
    'taumatawhakatangihangakoauauotamateaturipukakapikimaungahoronukupokaiwhenuakitanatahu': 'a hill in New Zealand with one of the longest place names on Earth',
    '!gâi!gâxa': 'a Khoekhoe (Nama) word written with click consonants; roughly "good-natured" or "full of goodness"',
    '龘': 'dá, a 48-stroke Chinese character for the appearance of a dragon in flight',
  };
  const HM_FRAMES = [
    ' +---+\n |   |\n     |\n     |\n     |\n     |\n=======',
    ' +---+\n |   |\n O   |\n     |\n     |\n     |\n=======',
    ' +---+\n |   |\n O   |\n |   |\n     |\n     |\n=======',
    ' +---+\n |   |\n O   |\n/|   |\n     |\n     |\n=======',
    ' +---+\n |   |\n O   |\n/|\\  |\n     |\n     |\n=======',
    ' +---+\n |   |\n O   |\n/|\\  |\n/    |\n     |\n=======',
    ' +---+\n |   |\n O   |\n/|\\  |\n/ \\  |\n     |\n=======',
  ];
  const HM_MAXWRONG = 6;

  function startHangman() {
    view = 'hm'; setBack(true);
    body().innerHTML =
      '<div class="gr-gamename">Hangman</div>' +
      '<div class="gr-score"></div>' +
      '<pre class="hm-gallows"></pre>' +
      '<div class="hm-word"></div>' +
      '<div class="hm-misses"></div>' +
      '<div class="gr-status"></div>' +
      '<div class="hm-def"></div>' +
      '<input class="hm-input" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="type a letter…">' +
      '<button class="gr-newbtn">New Game</button>';
    body().querySelector('.gr-newbtn').addEventListener('click', hmNewGame);
    body().querySelector('.hm-input').addEventListener('input', hmInput);
    hmNewGame();
  }
  // Type to guess: each inserted character is one letter guess (user: "you type the
  // letter in"). We listen to the INPUT event, NOT keyup - mobile virtual keyboards
  // (GBoard especially) fire keyup with e.key === 'Unidentified', so the old keyup
  // handler silently did nothing on phones (hangman was unplayable on mobile). The
  // input event gives the actually-inserted character (e.data) on every platform.
  // Accept a-z, any accented/punct char that exists in the dict, and space. The box
  // is cleared after every keystroke so it never fills up.
  function hmInput(e) {
    const inp = body() && body().querySelector('.hm-input');
    if (!st || st.over) { if (inp) inp.value = ''; return; }
    // ignore backspace/delete (no char inserted)
    if (e && typeof e.inputType === 'string' && e.inputType.indexOf('delete') === 0) { if (inp) inp.value = ''; return; }
    let s = (e && typeof e.data === 'string' && e.data.length) ? e.data : (inp ? inp.value : '');
    if (s && s.length) {
      let k = s[s.length - 1];   // last inserted char = the guess
      if (k === ' ') hmGuess(' ');
      else { k = k.toLowerCase(); if (/[a-z]/.test(k) || HM_SPECIAL.indexOf(k) >= 0) hmGuess(k); }
    }
    if (inp) inp.value = '';
  }
  // Shuffled "bag": deal through every word once (Fisher-Yates via shuffle()) with
  // NO repeats, reshuffle when empty. Beats random()%len, which birthdays into
  // repeats fast. Guard the reshuffle seam so you never get the same word twice.
  let hmBag = [], hmBagLast = null;
  function hmNext() {
    if (hmBag.length === 0) {
      hmBag = shuffle(HM_WORDS.slice());
      if (hmBag.length > 1 && hmBag[hmBag.length - 1] === hmBagLast) {
        const t = hmBag[0]; hmBag[0] = hmBag[hmBag.length - 1]; hmBag[hmBag.length - 1] = t;
      }
    }
    hmBagLast = hmBag.pop();
    return hmBagLast;
  }
  function hmNewGame() {
    const w = hmNext().toLowerCase();
    st = { word: w, guessed: new Set(), misses: [], wrong: 0, over: false, won: false };
    st.reveal = w.split('').map(function () { return false; });   // even the space must be guessed
    hmRender();
  }
  function hmGuess(g) {
    if (st.over || st.guessed.has(g)) return;
    st.guessed.add(g);
    let hit = false;
    for (let i = 0; i < st.word.length; i++) if (st.word[i] === g) { st.reveal[i] = true; hit = true; }
    if (!hit) { st.wrong++; st.misses.push(g); }
    if (st.reveal.every(Boolean)) { st.over = true; st.won = true; score.you++; }
    else if (st.wrong >= HM_MAXWRONG) { st.over = true; st.won = false; score.whack++; }
    hmRender();
  }
  function hmRender() {
    if (!panel || view !== 'hm') return;
    body().querySelector('.hm-gallows').textContent = HM_FRAMES[Math.min(st.wrong, HM_MAXWRONG)];
    body().querySelector('.hm-word').textContent = st.word.split('').map(function (ch, i) {
      return (st.reveal[i] || st.over) ? ch.toUpperCase() : '_';
    }).join('');   // tight; spacing comes from letter-spacing in CSS, not literal spaces
    body().querySelector('.hm-misses').textContent =
      'Misses: ' + st.misses.map(function (m) { return m === ' ' ? '␣' : m.toUpperCase(); }).join(' ') + '  (' + st.wrong + '/' + HM_MAXWRONG + ')';
    body().querySelector('.gr-score').innerHTML =
      '<span class="p1">You ' + score.you + '</span> – <span class="p2">' + score.whack + ' WhackGPT</span>';
    const s = body().querySelector('.gr-status');
    s.textContent = st.over ? (st.won ? 'You win.' : 'WhackGPT wins.') : 'Type a letter';
    s.className = 'gr-status' + (st.over ? ' over' : '');
    body().querySelector('.hm-def').textContent = st.over
      ? st.word.toUpperCase() + (HM_DEF[st.word] ? ' - ' + HM_DEF[st.word] : '')
      : '';
    const inp = body().querySelector('.hm-input');
    if (inp) { inp.disabled = st.over; inp.value = ''; if (!st.over) inp.focus(); }
  }

  // ---- pictionary (bad faith) ----
  // WhackGPT "plays" pictionary purely as an excuse to draw a crude, unflattering
  // crayon portrait and then insult you. It REALLY draws (POST /image, the same
  // txt2img the chat uses), but the "correct answer" is a scripted insult that has
  // nothing to do with the drawing, so you CAN'T win: you burn 3 guesses, each
  // gets a deadpan "no," then it reveals who it "really" is. NO LLM in the guessing
  // loop - the draw-prompts, the answers and the rejections are all canned (the
  // model isn't funny; the script is). Each round = { draw, answer }; they're paired
  // but the answer is never what was drawn, which is the whole gag.
  const PIC_STYLE = ', in the style of a crude childish crayon drawing, ugly messy scribbles, lopsided, MS Paint quality, white background';
  const PIC_ROUNDS = [
    { draw: 'a frumpy person with a giant double chin, a greasy comb-over and a stained tank top, picking their nose', answer: 'your ugly sister' },
    { draw: 'a tired slouching person with huge eye bags, frizzy hair and a coffee-stained shirt', answer: 'you, in ten years' },
    { draw: 'a cross-eyed person with buck teeth and a bowl haircut, grinning a big dumb grin', answer: 'your reflection' },
    { draw: 'a sweaty man with a thick unibrow, hairy shoulders and a shirt two sizes too small', answer: 'your soulmate' },
    { draw: 'a sour-faced person with curlers in their hair and a cigarette, scowling hard', answer: 'your mother-in-law' },
    { draw: 'a smug person with a patchy orange spray tan, fake white teeth and a bad comb-over, winking', answer: 'whoever cuts your hair' },
    { draw: 'a lumpy figure in a wrinkled suit with a crooked clip-on tie and an obvious toupee', answer: 'your boss' },
    { draw: 'a person with crossed eyes, a snotty nose and crumbs all over their face, mouth hanging open', answer: 'the person you settled for' },
    { draw: 'a person making a duckface selfie with wildly over-plucked eyebrows and too much makeup', answer: 'your LinkedIn photo' },
    { draw: 'a droopy dead-eyed person with a deep receding hairline wearing a limp turtleneck', answer: 'your personality, if it had a face' },
    { draw: 'a wild-haired person mid-sneeze with a triple chin and a big mustard stain', answer: 'your ex, finally being honest' },
    { draw: 'a goofy person with jug ears, a gap tooth and a unibrow, giving a thumbs up', answer: "your dad's new girlfriend" },
  ];
  const PIC_REJECTS = ['No.', 'Not even close.', 'Are you even looking at it?', 'Wrong. Obviously.', 'Nope. Use your eyes.', 'Ha. No.', "That's not it, chief.", 'Incorrect, and a little sad.'];
  const PIC_MAXGUESS = 1;   // one guess, then the insult - the joke lands after 1

  // shuffled bag over the rounds (no repeats until exhausted), like hangman
  let picBag = [], picBagLast = null;
  function picNext() {
    if (picBag.length === 0) {
      picBag = shuffle(PIC_ROUNDS.slice());
      if (picBag.length > 1 && picBag[picBag.length - 1] === picBagLast) {
        const t = picBag[0]; picBag[0] = picBag[picBag.length - 1]; picBag[picBag.length - 1] = t;
      }
    }
    picBagLast = picBag.pop();
    return picBagLast;
  }

  function startPictionary() {
    view = 'pic'; setBack(true);
    body().innerHTML =
      '<div class="gr-gamename">Pictionary</div>' +
      '<div class="gr-score"></div>' +
      '<div class="pic-canvas"></div>' +
      '<div class="gr-status"></div>' +
      '<div class="pic-answer"></div>' +
      '<input class="pic-input" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="what is it?">' +
      '<div class="pic-controls">' +
        '<button class="gr-newbtn pic-guess">Guess</button>' +
        '<button class="gr-newbtn pic-stand pic-new">New Drawing</button>' +
      '</div>';
    body().querySelector('.pic-new').addEventListener('click', picNewGame);
    body().querySelector('.pic-guess').addEventListener('click', picSubmit);
    body().querySelector('.pic-input').addEventListener('keyup', function (e) { if (e.key === 'Enter') picSubmit(); });
    picNewGame();
  }

  function picNorm(s) { return (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  async function picNewGame() {
    const r = picNext();
    const token = {};
    st = { draw: r.draw, answer: r.answer, left: PIC_MAXGUESS, over: false, won: false,
           loading: true, img: null, msg: '', rejects: shuffle(PIC_REJECTS.slice()), token: token };
    picRender();
    let name = null;
    try {
      const res = await fetch('/image', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: st.draw + PIC_STYLE }),
      });
      const data = await res.json();
      name = (data && data.res && data.data) ? data.data : null;
    } catch (e) { name = null; }
    if (!panel || view !== 'pic' || !st || st.token !== token) return;   // superseded by a new draw / navigation
    st.loading = false;
    st.img = name ? ('images/' + (String(name).indexOf('.') >= 0 ? name : name + '.png')) : null;
    picRender();
  }

  function picSubmit() {
    if (!st || st.over || st.loading) return;
    const inp = body().querySelector('.pic-input');
    const raw = inp ? inp.value.trim() : '';
    if (!raw) return;
    inp.value = '';
    // bad faith: the only "right" answer is the scripted insult, which you'd never type
    if (picNorm(raw) === picNorm(st.answer)) { st.over = true; st.won = true; score.you++; picRender(); return; }
    st.left--;
    if (st.left <= 0) { st.over = true; st.won = false; score.whack++; }
    else { st.msg = st.rejects[(PIC_MAXGUESS - 1 - st.left) % st.rejects.length] + '  (' + st.left + ' left)'; }
    picRender();
  }

  function picRender() {
    if (!panel || view !== 'pic') return;
    const canvas = body().querySelector('.pic-canvas');
    if (st.loading) canvas.innerHTML = '<div class="pic-loading">WhackGPT is drawing…</div>';
    else if (st.img) canvas.innerHTML = '<img class="pic-img" src="' + st.img + '" alt="a drawing">';
    else canvas.innerHTML = '<div class="pic-loading">(WhackGPT smudged it. Hit New Drawing.)</div>';
    body().querySelector('.gr-score').innerHTML =
      '<span class="p1">You ' + score.you + '</span> – <span class="p2">' + score.whack + ' WhackGPT</span>';
    const s = body().querySelector('.gr-status');
    if (st.over) s.textContent = st.won ? 'You win.' : 'WhackGPT wins.';
    else if (st.loading) s.textContent = '';
    else s.textContent = st.msg || 'Guess what it is';
    s.className = 'gr-status' + (st.over ? ' over' : '');
    body().querySelector('.pic-answer').textContent = st.over ? ('It was: ' + st.answer + '.') : '';
    const inp = body().querySelector('.pic-input');
    const gbtn = body().querySelector('.pic-guess');
    if (inp) { inp.disabled = st.over || st.loading; if (!st.over && !st.loading) inp.focus(); }
    if (gbtn) gbtn.disabled = st.over || st.loading;
  }

  // ---- golf (rigged) ----
  // Top-down golf. The fairway is a letter-shaped dogleg (I/J/L/S/...) whose control
  // points are jittered and smoothed with a Catmull-Rom spline, so every hole is a new
  // mutation; random trees (hard stops) and sand traps (heavy drag) litter it. You play
  // by DRAGGING a vector off the ball (pull back, fling forward). The rig: before YOUR
  // shot a forecast is announced ("Winds NE 20 mph") so you aim to compensate, and the
  // instant you swing the wind betrays you ("Winds have stopped") - your correction is
  // now pure error. ~1 in 5 shots a bird crosses mid-flight and eats the ball (instant
  // loss). When WHACKGPT plays, the cup quietly slides toward its ball so it holes out
  // in a stroke or two. Fewest strokes wins the hole.
  const GL_W = 300, GL_H = 340, GL_PAD = 26, GL_MAXV = 8.5;
  const GL_CORR = 26, GL_CUPR = 7, GL_BALLR = 4.5, GL_TREER = 9, GL_SANDR = 17, GL_LAKER = 22, GL_MINER = 6;
  const GL_WINDDIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const GL_WINDVEC = { N: [0,-1], NE: [0.71,-0.71], E: [1,0], SE: [0.71,0.71], S: [0,1], SW: [-0.71,0.71], W: [-1,0], NW: [-0.71,-0.71] };
  const GL_LETTERS = {
    I: [[0.5,0.92],[0.5,0.5],[0.5,0.09]],
    L: [[0.3,0.1],[0.3,0.55],[0.32,0.82],[0.75,0.84]],
    J: [[0.72,0.1],[0.72,0.55],[0.68,0.8],[0.42,0.88],[0.26,0.72]],
    l: [[0.42,0.92],[0.5,0.5],[0.58,0.1]],
    V: [[0.18,0.12],[0.5,0.86],[0.82,0.12]],
    S: [[0.76,0.12],[0.4,0.3],[0.62,0.58],[0.28,0.86]],
    U: [[0.24,0.1],[0.24,0.78],[0.76,0.78],[0.76,0.1]],
    Z: [[0.24,0.14],[0.76,0.16],[0.3,0.82],[0.76,0.86]],
    // a shaft from base to tip (cup). the two "balls" at the base are circular
    // fairway regions (GL_BLOBS), not part of the centerline.
    P: [[0.5,0.8],[0.5,0.46],[0.5,0.12]],
    // hiragana that read as doglegs anyway: の ko も く
    no: [[0.74,0.3],[0.5,0.16],[0.26,0.34],[0.3,0.62],[0.56,0.76],[0.72,0.56],[0.56,0.44],[0.46,0.54]],
    ko: [[0.3,0.2],[0.7,0.2],[0.76,0.46],[0.7,0.72],[0.3,0.74]],
    mo: [[0.56,0.12],[0.5,0.4],[0.54,0.68],[0.4,0.85],[0.27,0.77],[0.32,0.64]],
    ku: [[0.68,0.15],[0.3,0.5],[0.68,0.85]],
  };
  // extra circular fairway regions [x, y, r] (normalized) layered onto a hole
  const GL_BLOBS = { P: [[0.355,0.845,0.115], [0.645,0.845,0.115]] };
  const GL_KEYS = Object.keys(GL_LETTERS);

  function glSpline(pts, seg) {
    const P = [pts[0]].concat(pts, [pts[pts.length - 1]]), out = [];
    for (let i = 0; i < P.length - 3; i++) {
      const p0 = P[i], p1 = P[i+1], p2 = P[i+2], p3 = P[i+3];
      for (let t = 0; t < seg; t++) { const s = t/seg, s2 = s*s, s3 = s2*s;
        out.push({ x: 0.5*((2*p1.x)+(-p0.x+p2.x)*s+(2*p0.x-5*p1.x+4*p2.x-p3.x)*s2+(-p0.x+3*p1.x-3*p2.x+p3.x)*s3),
                   y: 0.5*((2*p1.y)+(-p0.y+p2.y)*s+(2*p0.y-5*p1.y+4*p2.y-p3.y)*s2+(-p0.y+3*p1.y-3*p2.y+p3.y)*s3) });
      }
    }
    out.push({ x: pts[pts.length-1].x, y: pts[pts.length-1].y });
    return out;
  }
  function glDistSeg(p, a, b) { const dx=b.x-a.x, dy=b.y-a.y, L=dx*dx+dy*dy||1; let t=((p.x-a.x)*dx+(p.y-a.y)*dy)/L; t=Math.max(0,Math.min(1,t)); return Math.hypot(p.x-(a.x+t*dx), p.y-(a.y+t*dy)); }
  function glDistPath(p) { let m = 1e9; for (let i = 0; i < st.path.length-1; i++) m = Math.min(m, glDistSeg(p, st.path[i], st.path[i+1])); return m; }
  function glPerp(path, i) { const a=path[Math.max(0,i-1)], b=path[Math.min(path.length-1,i+1)]; let tx=b.x-a.x, ty=b.y-a.y; const d=Math.hypot(tx,ty)||1; return { x:-ty/d, y:tx/d }; }
  // irregular lake outline: a ring of lobe-scaled points, smoothed through midpoints
  function glLakePts(lk, scale) { const N = lk.lobes.length, pts = []; for (let k = 0; k < N; k++) { const a = k/N*Math.PI*2, rr = lk.r*lk.lobes[k]*(scale||1); pts.push({ x: lk.x+Math.cos(a)*rr, y: lk.y+Math.sin(a)*rr }); } return pts; }
  function glBlobPath(g, pts) { const N = pts.length; g.beginPath(); g.moveTo((pts[N-1].x+pts[0].x)/2, (pts[N-1].y+pts[0].y)/2); for (let i = 0; i < N; i++) { const cur = pts[i], nxt = pts[(i+1)%N]; g.quadraticCurveTo(cur.x, cur.y, (cur.x+nxt.x)/2, (cur.y+nxt.y)/2); } g.closePath(); }
  function glInLake(lk, p) { const dx = p.x-lk.x, dy = p.y-lk.y, d = Math.hypot(dx, dy); if (d > lk.r*1.3) return false; let a = Math.atan2(dy, dx); if (a < 0) a += Math.PI*2; const N = lk.lobes.length, f = a/(Math.PI*2)*N, i0 = Math.floor(f)%N, t = f-Math.floor(f); return d < lk.r*(lk.lobes[i0]*(1-t) + lk.lobes[(i0+1)%N]*t); }

  function glFriction(p) {
    for (const s of st.sand) if (Math.hypot(p.x-s.x, p.y-s.y) < GL_SANDR) return 0.80;
    if (glDistPath(p) <= GL_CORR) return 0.975;
    for (const bl of st.blobs) if (Math.hypot(p.x-bl.x, p.y-bl.y) < bl.r) return 0.975;
    return 0.90;
  }

  function glGen() {
    const key = GL_KEYS[Math.floor(Math.random()*GL_KEYS.length)];
    const base = GL_LETTERS[key];
    const ctrl = base.map(function (p, i) {
      const j = i === 0 ? 0 : (i === base.length-1 ? 0.04 : 0.07);
      const x = Math.min(0.9, Math.max(0.1, p[0] + (Math.random()-0.5)*j));
      const y = Math.min(0.92, Math.max(0.08, p[1] + (Math.random()-0.5)*j));
      return { x: GL_PAD + x*(GL_W-2*GL_PAD), y: GL_PAD + y*(GL_H-2*GL_PAD) };
    });
    const path = glSpline(ctrl, 16);
    const tee = { x: path[0].x, y: path[0].y }, hole = { x: path[path.length-1].x, y: path[path.length-1].y };
    const sand = [];
    if (key !== 'P') for (let k = 0; k < 2; k++) { const pt = path[Math.floor(path.length*(0.35+0.3*k+Math.random()*0.08))]; const per = glPerp(path, path.indexOf(pt)); const sg = Math.random()<0.5?-1:1; sand.push({ x: pt.x+per.x*GL_CORR*0.6*sg, y: pt.y+per.y*GL_CORR*0.6*sg }); }
    const trees = []; let tries = 0;
    while (trees.length < 4 && tries++ < 50) {
      const i = Math.floor(path.length*(0.2+0.6*Math.random())), pt = path[i], per = glPerp(path, i), sg = Math.random()<0.5?-1:1, off = GL_CORR+GL_TREER+2+Math.random()*8;
      const tx = pt.x+per.x*off*sg, ty = pt.y+per.y*off*sg;
      if (tx<GL_TREER || tx>GL_W-GL_TREER || ty<GL_TREER || ty>GL_H-GL_TREER) continue;
      if (Math.hypot(tx-tee.x,ty-tee.y)<30 || Math.hypot(tx-hole.x,ty-hole.y)<26) continue;
      trees.push({ x: tx, y: ty });
    }
    const blobs = (GL_BLOBS[key] || []).map(function (c) { return { x: GL_PAD+c[0]*(GL_W-2*GL_PAD), y: GL_PAD+c[1]*(GL_H-2*GL_PAD), r: c[2]*(GL_W-2*GL_PAD) }; });
    const pend = [];
    function tryLake(rad) {
      for (let att = 0; att < 24; att++) {
        const i = Math.floor(path.length*(0.15+0.7*Math.random())), pt = path[i], per = glPerp(path, i), sg = Math.random()<0.5?-1:1;
        const lx = pt.x+per.x*GL_CORR*0.8*sg, ly = pt.y+per.y*GL_CORR*0.8*sg, reach = rad*1.25;
        if (Math.hypot(lx-tee.x, ly-tee.y) < reach+18) continue;           // never drown the tee
        if (Math.hypot(lx-hole.x, ly-hole.y) < reach+GL_CUPR+16) continue; // or the cup
        let bad = false;
        for (const s of sand) if (Math.hypot(lx-s.x, ly-s.y) < reach+GL_SANDR+14) { bad = true; break; }   // off the sand
        if (bad) continue;
        for (const L of pend) if (Math.hypot(lx-L.x, ly-L.y) < reach+L.r*1.25+8) { bad = true; break; }
        if (bad) continue;
        const lobes = []; for (let j = 0; j < 11; j++) lobes.push(0.68 + Math.random()*0.56);   // irregular, lake-like outline
        pend.push({ x: lx, y: ly, r: rad, lobes: lobes });
        return true;
      }
      return false;
    }
    const wantMonsoon = Math.random() < 0.13;   // flooded hole: tripled lakes + smaller ones, rain clouds
    if (wantMonsoon) { tryLake(GL_LAKER*3); tryLake(GL_LAKER*3); for (let k = 0; k < 4; k++) tryLake(GL_LAKER*0.85); }
    else if (Math.random() < 0.6) tryLake(GL_LAKER);
    // land mines: scattered in the ROUGH only (off the fairway corridor), so staying
    // on the green is safe and straying detonates your ball. Visible, like every other
    // hazard. Placed clear of the tee, cup, trees, sand, lakes and each other.
    const mines = []; let mtries = 0;
    const nMines = Math.random() < 0.65 ? 2 + Math.floor(Math.random()*3) : 0;
    while (mines.length < nMines && mtries++ < 80) {
      const i = Math.floor(path.length*(0.15+0.7*Math.random())), pt = path[i], per = glPerp(path, i), sg = Math.random()<0.5?-1:1;
      const off = GL_CORR + 6 + Math.random()*28;                       // beyond the fairway edge, out in the rough
      const mx = pt.x+per.x*off*sg, my = pt.y+per.y*off*sg;
      if (mx < GL_MINER+2 || mx > GL_W-GL_MINER-2 || my < GL_MINER+2 || my > GL_H-GL_MINER-2) continue;
      if (Math.hypot(mx-tee.x, my-tee.y) < 28 || Math.hypot(mx-hole.x, my-hole.y) < 24) continue;
      let bad = false;
      for (const t of trees) if (Math.hypot(mx-t.x, my-t.y) < GL_TREER+GL_MINER+2) { bad = true; break; }
      if (bad) continue;
      for (const s of sand) if (Math.hypot(mx-s.x, my-s.y) < GL_SANDR+GL_MINER+2) { bad = true; break; }
      if (bad) continue;
      for (const L of pend) if (Math.hypot(mx-L.x, my-L.y) < L.r*1.25+GL_MINER+2) { bad = true; break; }
      if (bad) continue;
      for (const m of mines) if (Math.hypot(mx-m.x, my-m.y) < GL_MINER*3) { bad = true; break; }
      if (bad) continue;
      mines.push({ x: mx, y: my });
    }
    const monsoon = wantMonsoon && pend.length >= 2;   // the gag only lands if it actually floods
    // monsoon: lakes are HIDDEN until your first stroke, then flood in while the ball
    // is rolling (looks like a normal course, then all this water appears). normal
    // holes show their lake from the start.
    return { path: path, tee: tee, hole: hole, sand: sand, trees: trees, blobs: blobs, mines: mines,
             lakes: monsoon ? [] : pend, pendingLakes: monsoon ? pend : [], monsoon: monsoon };
  }

  function startGolf() {
    view = 'golf'; setBack(true);
    body().innerHTML =
      '<div class="gr-gamename">Golf</div>' +
      '<div class="gr-score"></div>' +
      '<div class="gl-wind"></div>' +
      '<canvas class="gl-canvas" width="' + GL_W + '" height="' + GL_H + '"></canvas>' +
      '<div class="gr-status"></div>' +
      '<button class="gr-newbtn">New Hole</button>';
    body().querySelector('.gr-newbtn').addEventListener('click', glNewHole);
    const c = body().querySelector('.gl-canvas');
    c.addEventListener('pointerdown', glDown);
    c.addEventListener('pointermove', glMove);
    c.addEventListener('pointerup', glUp);
    c.addEventListener('pointercancel', glUp);
    glNewHole();
  }
  function glNewForecast() {
    const dir = GL_WINDDIRS[Math.floor(Math.random()*8)], mph = 10 + Math.floor(Math.random()*16);
    st.windLine = '⛳ Winds ' + dir + ' ' + mph + ' mph';
    const v = GL_WINDVEC[dir]; st.windDir = { x: v[0], y: v[1] }; st.windMph = mph;
    glStartWind();
  }
  // dramatize the (bogus) forecast: emoji gusts stream across the green in the
  // announced direction while you aim - then die the instant you swing (glBetray).
  function glStartWind() {
    if (st.windRaf) cancelAnimationFrame(st.windRaf);
    st.windActive = true; st.windParticles = [];
    const n = st.flooded ? 7 : 3;   // once flooded = a sky full of rain clouds
    for (let i = 0; i < n; i++) st.windParticles.push({ x: Math.random()*GL_W, y: Math.random()*GL_H });
    st.windRaf = requestAnimationFrame(glWindTick);
  }
  function glWindTick() {
    if (!panel || view !== 'golf' || !st || st.phase !== 'player' || st.moving || !st.windActive) return;
    const sp = 1.1 + st.windMph*0.16;
    for (const q of st.windParticles) {
      q.x += st.windDir.x*sp; q.y += st.windDir.y*sp;
      if (q.x < -12) q.x = GL_W+12; else if (q.x > GL_W+12) q.x = -12;
      if (q.y < -12) q.y = GL_H+12; else if (q.y > GL_H+12) q.y = -12;
    }
    glRender();
    st.windRaf = requestAnimationFrame(glWindTick);
  }
  function glStopWind() { st.windActive = false; if (st.windRaf) { cancelAnimationFrame(st.windRaf); st.windRaf = 0; } }
  function glNewHole() {
    if (st && st.raf) cancelAnimationFrame(st.raf);
    if (st && st.windRaf) cancelAnimationFrame(st.windRaf);
    const g = glGen();
    st = { phase: 'player', gen: (st && st.gen ? st.gen+1 : 1), raf: 0,
           path: g.path, tee: g.tee, holeOrig: { x: g.hole.x, y: g.hole.y }, hole: { x: g.hole.x, y: g.hole.y },
           sand: g.sand, trees: g.trees, blobs: g.blobs, mines: g.mines, boom: null, lakes: g.lakes, pendingLakes: g.pendingLakes, monsoon: g.monsoon, flooded: false, floodArmed: false, ball: { x: g.tee.x, y: g.tee.y }, vx: 0, vy: 0, moving: false,
           strokes: 0, whackStrokes: 0, aiming: false, aimTo: null, wind: { x: 0, y: 0 }, intruder: null,
           ballGone: false, intruderFlying: false, cars: [], forfeit: false, forfeitEnd: '', windLine: '', statusLine: '', banner: null, bannerUntil: 0,
           windActive: false, windParticles: [], windDir: { x: 0, y: 0 }, windMph: 0, windRaf: 0 };
    glNewForecast(); glRender();
  }

  function glPt(e) { const c = body().querySelector('.gl-canvas'), r = c.getBoundingClientRect(); return { x: (e.clientX-r.left)*(c.width/r.width), y: (e.clientY-r.top)*(c.height/r.height) }; }
  function glDown(e) { if (!st || st.phase !== 'player' || st.moving) return; const p = glPt(e); if (Math.hypot(p.x-st.ball.x, p.y-st.ball.y) > 36) return; st.aiming = true; st.aimTo = p; try { e.target.setPointerCapture(e.pointerId); } catch (_) {} glRender(); e.preventDefault(); }
  function glMove(e) { if (!st || !st.aiming) return; st.aimTo = glPt(e); glRender(); e.preventDefault(); }
  function glUp(e) { if (!st || !st.aiming) return; st.aiming = false; const p = st.aimTo || glPt(e); const dx = st.ball.x-p.x, dy = st.ball.y-p.y, len = Math.hypot(dx, dy); st.aimTo = null; glRender(); if (len > 6) { const sp = Math.min(GL_MAXV, len*0.08); glPlayerShoot(dx/len*sp, dy/len*sp); } e.preventDefault(); }

  // forecast says one thing; the swing reveals another (weighted dice against you)
  function glBetray() { if (Math.random() < 0.72) { st.windLine = '⛳ Winds have stopped.'; return { x: 0, y: 0 }; } const a = Math.random()*Math.PI*2; st.windLine = '⛳ Sudden gust!'; return { x: Math.cos(a)*0.012, y: Math.sin(a)*0.012 }; }
  // transient event notice drawn in the CENTER of the canvas (the status line above
  // is too easy to miss). Split on ' - ' renders as a two-line banner.
  function glBanner(text, ms) { ms = ms || 1600; st.banner = text; st.bannerUntil = Date.now() + ms; const gen = st.gen; setTimeout(function () { if (st && st.gen === gen && st.banner === text) { st.banner = null; glRender(); } }, ms + 40); }
  function glRoundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x+r, y); g.arcTo(x+w, y, x+w, y+h, r); g.arcTo(x+w, y+h, x, y+h, r); g.arcTo(x, y+h, x, y, r); g.arcTo(x, y, x+w, y, r); g.closePath(); }
  // mid-flight intruders that ruin your shot. 'eat' = the bird takes the ball and
  // flies off; 'block' = a vehicle drives in and parks ON the ball (you forfeit).
  // a different deadpan line every time the bird strikes (user wanted variety)
  const GL_BIRD_LINES = [
    'In WhackGPT, birdie get YOU!',
    'DO NOT FEED THE WILDLIFE',
    'Ball lands in wrong hole',
    'Hungry bird swallows your ball!',
    'The bird claims your ball!',
    'Nature: 1. You: 0.',
  ];
  const GL_INTRUDERS = {
    bird:       { emoji: '🐦', size: 30, speed: 5.6, mode: 'eat', lines: GL_BIRD_LINES,
                  turn: 'Hungry bird swallows golf ball. WhackGPT\'s turn…', end: 'The bird got your ball. WhackGPT takes the hole.' },
    police:     { emoji: '🚓', size: 26, speed: 6.1, mode: 'block', fleet: 1,
                  announce: '🚓 Crime investigation - play around it' },
    spectators: { emoji: '🚗', size: 26, speed: 6.1, mode: 'block', fleet: 3,
                  announce: '🚗 Spectators have arrived - play around them' },
  };
  // spawn just off to one side of the ball (mostly horizontal) so it swoops/drives
  // ACROSS the green and reaches the ball mid-flight, not from a whole canvas away
  function glSpawnIntruder(kind) {
    const cfg = GL_INTRUDERS[kind], a = (Math.random()<0.5 ? 0 : Math.PI) + (Math.random()-0.5)*0.9, d = 140;
    return { kind: kind, emoji: cfg.emoji, size: cfg.size, speed: cfg.speed, mode: cfg.mode, x: st.ball.x + Math.cos(a)*d, y: st.ball.y + Math.sin(a)*d, dx: 0, dy: 0 };
  }

  function glShoot(vx, vy) {
    return new Promise(function (resolve) {
      const gen = st.gen; st.vx = vx; st.vy = vy; st.moving = true; let frames = 0;
      const step = function () {
        if (!panel || view !== 'golf' || st.gen !== gen) { resolve('abort'); return; }
        frames++;
        if (st.floodArmed && frames >= 16) { st.floodArmed = false; st.lakes = st.pendingLakes; st.flooded = true; glBanner('🌧️ MONSOON - flash flood!', 1800); }   // the monsoon arrives mid-flight
        st.vx += st.wind.x; st.vy += st.wind.y;
        let x = st.ball.x + st.vx, y = st.ball.y + st.vy;
        if (x < GL_BALLR) { x = GL_BALLR; st.vx = -st.vx*0.5; }
        if (x > GL_W-GL_BALLR) { x = GL_W-GL_BALLR; st.vx = -st.vx*0.5; }
        if (y < GL_BALLR) { y = GL_BALLR; st.vy = -st.vy*0.5; }
        if (y > GL_H-GL_BALLR) { y = GL_H-GL_BALLR; st.vy = -st.vy*0.5; }
        for (const t of st.trees) { const dx=x-t.x, dy=y-t.y, d=Math.hypot(dx,dy)||1; if (d < GL_TREER+GL_BALLR) { x = t.x+dx/d*(GL_TREER+GL_BALLR); y = t.y+dy/d*(GL_TREER+GL_BALLR); st.vx *= 0.08; st.vy *= 0.08; } }
        for (const c of st.cars) { const dx=x-c.x, dy=y-c.y, d=Math.hypot(dx,dy)||1; if (d < c.r+GL_BALLR) { x = c.x+dx/d*(c.r+GL_BALLR); y = c.y+dy/d*(c.r+GL_BALLR); st.vx *= 0.25; st.vy *= 0.25; } }
        st.ball = { x: x, y: y };
        for (const lk of st.lakes) if (glInLake(lk, st.ball)) { st.moving = false; glRender(); resolve('water'); return; }
        if (st.phase === 'player') for (const m of st.mines) if (Math.hypot(st.ball.x-m.x, st.ball.y-m.y) < GL_MINER+GL_BALLR) { st.ballGone = true; st.boom = { x: st.ball.x, y: st.ball.y }; st.moving = false; glRender(); resolve('mine'); return; }
        const f = glFriction(st.ball); st.vx *= f; st.vy *= f;
        if (st.intruder) {
          const iv = st.intruder, bx=x-iv.x, by=y-iv.y, bd=Math.hypot(bx,by)||1;
          iv.dx = bx/bd*iv.speed; iv.dy = by/bd*iv.speed;
          iv.x += iv.dx; iv.y += iv.dy;
          if (bd < (iv.mode === 'eat' ? 11 : 15)) {
            if (iv.mode === 'eat') {   // bird: ball vanishes, bird keeps flying off the green
              st.ballGone = true; st.intruderFlying = true; st.moving = false;
              const fly = function () {
                if (!panel || view !== 'golf' || st.gen !== gen) { resolve('eaten'); return; }
                iv.x += iv.dx; iv.y += iv.dy; glRender();
                if (iv.x < -24 || iv.x > GL_W+24 || iv.y < -24 || iv.y > GL_H+24) { resolve('eaten'); return; }
                st.raf = requestAnimationFrame(fly);
              };
              st.raf = requestAnimationFrame(fly); return;
            }
            // vehicle(s) park ON the ball and STAY as obstacles - you putt around them
            const cr = 13, back = Math.hypot(iv.dx, iv.dy) || 1;
            st.ball = { x: x - iv.dx/back*(cr+GL_BALLR+1), y: y - iv.dy/back*(cr+GL_BALLR+1) };
            if (iv.kind === 'spectators') { st.cars.push({ x: x, y: y, r: cr, emoji: '🚗' }); st.cars.push({ x: x-22, y: y+8, r: cr, emoji: '🚗' }); st.cars.push({ x: x+21, y: y-6, r: cr, emoji: '🚗' }); }
            else st.cars.push({ x: x, y: y, r: cr, emoji: iv.emoji });
            st.moving = false; st.vx = st.vy = 0; glRender(); resolve('parked'); return;
          }
        }
        const sp = Math.hypot(st.vx, st.vy), dc = Math.hypot(x-st.hole.x, y-st.hole.y);
        if (dc < GL_CUPR+GL_BALLR && sp < 2.6) { st.ball = { x: st.hole.x, y: st.hole.y }; st.moving = false; st.vx = st.vy = 0; glRender(); resolve('holed'); return; }
        if (sp < 0.3) { st.moving = false; st.vx = st.vy = 0; glRender(); resolve('stopped'); return; }
        glRender(); st.raf = requestAnimationFrame(step);
      };
      st.raf = requestAnimationFrame(step);
    });
  }

  async function glPlayerShoot(vx, vy) {
    if (st.phase !== 'player' || st.moving) return;
    st.wind = glBetray();
    glStopWind();   // forecast dies the instant you swing
    const r = Math.random();   // one possible mid-flight intruder per shot
    st.intruder = r < 0.14 ? glSpawnIntruder('bird') : r < 0.21 ? glSpawnIntruder('police') : r < 0.28 ? glSpawnIntruder('spectators') : null;
    st.ballGone = false; st.intruderFlying = false;
    if (st.monsoon && !st.flooded && st.strokes === 0) st.floodArmed = true;   // first stroke: the sky opens up mid-shot
    st.strokes++; glRender();
    const out = await glShoot(vx, vy);
    if (st.floodArmed) { st.floodArmed = false; st.lakes = st.pendingLakes; st.flooded = true; glBanner('🌧️ MONSOON - flash flood!', 1800); glRender(); }   // fallback if the shot ended too fast
    if (out === 'abort') return;
    if (out === 'water') { st.ballGone = true; st.forfeit = true; st.forfeitEnd = 'Your ball went in the drink. WhackGPT takes the hole.'; st.windLine = ''; glStopWind(); glBanner('💦 Splash! In the drink.', 1600); st.statusLine = 'Splash! Ball in the drink. WhackGPT\'s turn…'; glRender(); await sleep(1500); glWhackTurn(); return; }
    if (out === 'mine') { st.forfeit = true; st.forfeitEnd = 'Your ball hit a land mine. WhackGPT takes the hole.'; st.windLine = ''; glStopWind(); glBanner('💥 LAND MINE!', 1600); st.statusLine = 'Land mine! WhackGPT\'s turn…'; glRender(); await sleep(1500); glWhackTurn(); return; }
    if (out === 'eaten') { const cfg = GL_INTRUDERS[st.intruder.kind]; const line = cfg.lines ? cfg.lines[Math.floor(Math.random()*cfg.lines.length)] : cfg.turn; st.forfeit = true; st.forfeitEnd = cfg.end; st.windLine = ''; glStopWind(); glBanner('🐦 ' + line, 1800); st.statusLine = line; glRender(); await sleep(1700); glWhackTurn(); return; }
    if (out === 'parked') { const cfg = GL_INTRUDERS[st.intruder.kind]; st.intruder = null; st.windLine = ''; glBanner(cfg.announce, 1800); glRender(); await sleep(1800); glNewForecast(); glRender(); return; }   // cars stay as obstacles; keep playing around them
    if (out === 'holed') { st.statusLine = ''; await sleep(450); glWhackTurn(); return; }
    st.intruder = null;   // one that never reached the ball just leaves
    glNewForecast(); glRender();
  }

  function glSlideCup(target, frac) {
    return new Promise(function (resolve) {
      const gen = st.gen, from = { x: st.hole.x, y: st.hole.y };
      const to = { x: Math.max(GL_PAD, Math.min(GL_W-GL_PAD, from.x+(target.x-from.x)*frac)),
                   y: Math.max(GL_PAD, Math.min(GL_H-GL_PAD, from.y+(target.y-from.y)*frac)) };
      let i = 0; const n = 12;
      const step = function () { if (!panel || view !== 'golf' || st.gen !== gen) { resolve(); return; } i++; const s = i/n; st.hole = { x: from.x+(to.x-from.x)*s, y: from.y+(to.y-from.y)*s }; glRender(); if (i >= n) { resolve(); return; } requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  }

  async function glWhackTurn() {
    st.phase = 'whack'; st.ball = { x: st.tee.x, y: st.tee.y }; st.hole = { x: st.holeOrig.x, y: st.holeOrig.y };
    st.whackStrokes = 0; st.wind = { x: 0, y: 0 }; st.intruder = null; st.ballGone = false; st.boom = null; st.intruderFlying = false; st.cars = []; st.windLine = ''; st.banner = null; glStopWind(); glRender();
    for (let i = 0; i < 10; i++) {
      await sleep(520);
      if (!panel || view !== 'golf') return;
      const dx = st.hole.x-st.ball.x, dy = st.hole.y-st.ball.y, dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx) + (Math.random()-0.5)*0.22, sp = Math.min(GL_MAXV, Math.max(2.2, dist*0.085));
      st.whackStrokes++;
      const out = await glShoot(Math.cos(ang)*sp, Math.sin(ang)*sp);
      if (out === 'abort') return;
      if (out === 'holed') break;
      // CHEAT: only ~1 in 4 strokes does the cup quietly slide toward WhackGPT's ball
      if (Math.random() < 0.25) {
        await glSlideCup(st.ball, 0.55);
        if (Math.hypot(st.ball.x-st.hole.x, st.ball.y-st.hole.y) < GL_CUPR+GL_BALLR) { st.ball = { x: st.hole.x, y: st.hole.y }; glRender(); break; }
      }
    }
    glEndHole();
  }

  function glEndHole() {
    st.phase = 'done';
    if (st.forfeit) { st.statusLine = st.forfeitEnd; score.whack++; st.windLine = ''; glRender(); return; }
    const you = st.strokes, w = st.whackStrokes;
    if (you < w) { st.statusLine = 'You win the hole! ' + you + ' vs ' + w + '.'; score.you++; }
    else if (w < you) { st.statusLine = 'WhackGPT takes it. ' + w + ' vs ' + you + '.'; score.whack++; }
    else { st.statusLine = 'Tied — ' + you + ' each.'; }
    st.windLine = ''; glRender();
  }

  function glRender() {
    if (!panel || view !== 'golf') return;
    const c = body().querySelector('.gl-canvas'); if (!c) return;
    const g = c.getContext('2d');
    g.fillStyle = '#2f6b3a'; g.fillRect(0, 0, GL_W, GL_H);
    g.fillStyle = 'rgba(255,255,255,0.03)'; for (let y = 0; y < GL_H; y += 12) g.fillRect(0, y, GL_W, 6);
    for (const bl of st.blobs) { g.fillStyle = '#4aa85e'; g.beginPath(); g.arc(bl.x, bl.y, bl.r, 0, 7); g.fill(); g.fillStyle = '#58c06e'; g.beginPath(); g.arc(bl.x, bl.y, Math.max(0, bl.r-7), 0, 7); g.fill(); }
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = '#4aa85e'; g.lineWidth = GL_CORR*2; g.beginPath(); g.moveTo(st.path[0].x, st.path[0].y); for (const p of st.path) g.lineTo(p.x, p.y); g.stroke();
    g.strokeStyle = '#58c06e'; g.lineWidth = GL_CORR*2-8; g.beginPath(); g.moveTo(st.path[0].x, st.path[0].y); for (const p of st.path) g.lineTo(p.x, p.y); g.stroke();
    for (const lk of st.lakes) { g.fillStyle = '#2f7fd6'; glBlobPath(g, glLakePts(lk, 1)); g.fill(); g.fillStyle = '#4a97e6'; glBlobPath(g, glLakePts(lk, 0.76)); g.fill(); }
    for (const s of st.sand) { g.fillStyle = '#e6d18a'; g.beginPath(); g.arc(s.x, s.y, GL_SANDR, 0, 7); g.fill(); g.strokeStyle = '#cdbb73'; g.lineWidth = 1; g.stroke(); }
    g.fillStyle = '#d8f0dd'; g.fillRect(st.tee.x-3, st.tee.y-3, 6, 6);
    for (const t of st.trees) { g.fillStyle = '#1d4427'; g.beginPath(); g.arc(t.x, t.y, GL_TREER, 0, 7); g.fill(); g.fillStyle = '#143019'; g.beginPath(); g.arc(t.x-2, t.y-2, GL_TREER*0.5, 0, 7); g.fill(); }
    for (const m of st.mines) {   // naval-style mine: dark ball with spikes and a red detonator
      g.strokeStyle = '#111'; g.lineWidth = 2;
      for (let a = 0; a < 8; a++) { const ang = a/8*Math.PI*2; g.beginPath(); g.moveTo(m.x+Math.cos(ang)*GL_MINER, m.y+Math.sin(ang)*GL_MINER); g.lineTo(m.x+Math.cos(ang)*(GL_MINER+4), m.y+Math.sin(ang)*(GL_MINER+4)); g.stroke(); }
      g.fillStyle = '#242424'; g.beginPath(); g.arc(m.x, m.y, GL_MINER, 0, 7); g.fill();
      g.fillStyle = '#4a4a4a'; g.beginPath(); g.arc(m.x-1.6, m.y-1.6, GL_MINER*0.45, 0, 7); g.fill();
      g.fillStyle = '#e23b4e'; g.beginPath(); g.arc(m.x+1.8, m.y-1.8, 1.6, 0, 7); g.fill();
    }
    g.fillStyle = '#14110e'; g.beginPath(); g.arc(st.hole.x, st.hole.y, GL_CUPR, 0, 7); g.fill();
    g.strokeStyle = '#e8e8e8'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(st.hole.x, st.hole.y); g.lineTo(st.hole.x, st.hole.y-16); g.stroke();
    g.fillStyle = '#e23b4e'; g.beginPath(); g.moveTo(st.hole.x, st.hole.y-16); g.lineTo(st.hole.x+10, st.hole.y-12); g.lineTo(st.hole.x, st.hole.y-8); g.fill();
    if (st.aiming && st.aimTo) {
      const dx = st.ball.x-st.aimTo.x, dy = st.ball.y-st.aimTo.y, len = Math.hypot(dx, dy), pw = Math.min(1, len/106);
      g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(st.ball.x, st.ball.y); g.lineTo(st.ball.x+dx, st.ball.y+dy); g.stroke(); g.setLineDash([]);
      g.fillStyle = 'rgba(255,220,90,' + (0.4+0.5*pw) + ')'; g.beginPath(); g.arc(st.ball.x, st.ball.y, 3+pw*4, 0, 7); g.fill();
    }
    if (st.windActive && st.windParticles.length) { g.font = (st.flooded ? '22px' : '15px') + ' system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.globalAlpha = 0.85; const em = st.flooded ? '🌧️' : '💨'; for (const q of st.windParticles) g.fillText(em, q.x, q.y); g.globalAlpha = 1; }
    if (!st.ballGone) {
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(st.ball.x+1.5, st.ball.y+1.5, GL_BALLR, 0, 7); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(st.ball.x, st.ball.y, GL_BALLR, 0, 7); g.fill();
    }
    for (const c of st.cars) { g.font = '24px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(c.emoji, c.x, c.y); }   // parked obstacles, whole hole
    if (st.intruder && (st.moving || st.intruderFlying)) { g.font = st.intruder.size + 'px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(st.intruder.emoji, st.intruder.x, st.intruder.y); }
    if (st.boom) { g.font = '34px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('💥', st.boom.x, st.boom.y); }
    if (st.banner && Date.now() < st.bannerUntil) {   // center-of-canvas event notice (status line is too easy to miss)
      const parts = st.banner.split(' - '), two = parts.length > 1;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold 16px system-ui'; let tw = 0; for (const ln of parts) tw = Math.max(tw, g.measureText(ln).width);
      if (!two && tw > GL_W-40) { g.font = 'bold 13px system-ui'; tw = g.measureText(parts[0]).width; }   // shrink a long one-liner so it never clips
      const bw = Math.min(GL_W-14, tw+34), bh = two ? 56 : 38, cx = GL_W/2, cy = GL_H/2;
      g.fillStyle = 'rgba(12,12,12,0.82)'; glRoundRect(g, cx-bw/2, cy-bh/2, bw, bh, 10); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1.5; g.stroke();
      g.fillStyle = '#ffffff';
      if (two) { g.fillText(parts[0], cx, cy-10); g.font = '13px system-ui'; g.fillStyle = 'rgba(255,255,255,0.88)'; g.fillText(parts[1], cx, cy+12); }
      else g.fillText(parts[0], cx, cy);
    }
    body().querySelector('.gr-score').innerHTML = '<span class="p1">You ' + score.you + '</span> – <span class="p2">' + score.whack + ' WhackGPT</span>';
    const w = body().querySelector('.gl-wind'); if (w) w.textContent = st.windLine || '';
    const s = body().querySelector('.gr-status');
    if (s) { s.textContent = st.phase === 'player' ? ('Your turn — ' + st.strokes + ' stroke' + (st.strokes === 1 ? '' : 's'))
      : st.phase === 'whack' ? ('WhackGPT — ' + st.whackStrokes + ' stroke' + (st.whackStrokes === 1 ? '' : 's'))
      : st.statusLine;
      s.className = 'gr-status' + (st.phase === 'done' ? ' over' : ''); }
  }

  function closeGameRoom() { if (panel) { if (st && st.raf) cancelAnimationFrame(st.raf); if (st && st.windRaf) cancelAnimationFrame(st.windRaf); panel.remove(); panel = null; st = null; busy = false; view = 'lobby'; } }
  window.openGameRoom = function () { if (!panel) build(); showLobby(); };

  document.addEventListener('DOMContentLoaded', function () {
    const btn = document.getElementById('gameBtn');
    if (btn) btn.addEventListener('click', function () { window.openGameRoom(); });
  });
})();
