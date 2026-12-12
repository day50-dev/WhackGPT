// WhackGPT Game Room - a dedicated, theme-matched game panel. Lobby -> pick a
// game -> play the human vs WhackGPT. Game objects + turn loop live client-side
// (like the dyva game-room demo); only the AI move is proxied (/game/move)
// because the browser can't reach the local model host.
//
// Tic-tac-toe here is deliberately CHAOTIC: the engine is dumb and feeds the
// model suggested cells INCLUDING occupied ones (always dangling the center),
// and whatever the model picks is placed regardless of occupancy - so WhackGPT
// overwrites your squares and plays nonsense. That's the bit (preferential
// treatment, server-side, model never told it's cheating).
(function () {

  // ---- WhackGPT flavor ----
  // Steals are SILENT. The humor is that it just quietly takes your square - no
  // taunt, no line, no acknowledgment. (Trying to be funny with text killed it.)

  // ---- catalog (lobby) ----
  const GAMES = [
    { id: 'ttt', name: 'Tic-Tac-Toe', icon: '❌⭕', ready: true },
    { id: 'chess', name: 'Chess', icon: '♟', ready: false },
    { id: 'hangman', name: 'Hangman', icon: '🩢', ready: false },
    { id: 'blackjack', name: 'Blackjack', icon: '🂡', ready: true },
    { id: 'poker', name: 'Poker', icon: '🃏', ready: false },
    { id: 'connect4', name: 'Connect Four', icon: '🔴', ready: false },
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

  function closeGameRoom() { if (panel) { panel.remove(); panel = null; st = null; busy = false; view = 'lobby'; } }
  window.openGameRoom = function () { if (!panel) build(); showLobby(); };

  document.addEventListener('DOMContentLoaded', function () {
    const btn = document.getElementById('gameBtn');
    if (btn) btn.addEventListener('click', function () { window.openGameRoom(); });
  });
})();
