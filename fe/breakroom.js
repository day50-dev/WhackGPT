// WhackGPT Break Room - eavesdrop on the staff. Tap the welcome image and
// you're leaning in the doorway while the cast chats among themselves, off
// the phones, riffing on whatever customers have been bringing in.
//
// How the talking works: after each line, the client fires parallel requests
// to the room (everyone except whoever just spoke) and whoever comes back
// first gets to talk - that's the resolution that keeps the conversation
// rolling. Exception: if a line names someone specifically, only that person
// is asked, so they get the next word. You can type, but you're interrupting
// a break: you get a brush-off ("we're on break"), then a coworker reacts to
// the interruption, and the room carries on without you.
//
// All lines come from POST /breakroom/line, which is pure plumbing around the
// server's existing character personas. Nothing is saved; the room is fresh
// each visit.
(function () {
  const CAST = {
    fernando: { name: "Fernando", img: "whack-face.avif" },
    jacob: { name: "Jacob", img: "intern.avif" },
    carol: { name: "Carol", img: "harriet.avif" },
    daddy: { name: "Daddy", img: "daddy.avif" },
    marvin: { name: "Marvin", img: "marvin.avif" }, // doomsday android
  };
  const ALIASES = {
    fernando: ["fernando"],
    jacob: ["jacob"],
    carol: ["carol", "harriet"],
    daddy: ["daddy"],
    marvin: ["marvin"],
  };

  let panel = null;
  let lines = [];          // {who: castKey|"you", text}
  let rollTimer = null;
  let raceToken = 0;       // stale races post nothing
  let typingEl = null;

  // The room runs itself (idle chatter + listen-in both auto-generate), so left
  // alone it'll talk and play the soundtrack forever. Cap it: 20 min after your
  // last interaction, go quiet - cut the audio, the listen buffer, and the roll.
  // Any interaction (open / toggle listen / say something) re-arms the clock.
  const AUTO_QUIET_MS = 20 * 60 * 1000;
  let quietTimer = null;
  function armAutoQuiet() { clearTimeout(quietTimer); quietTimer = setTimeout(autoQuiet, AUTO_QUIET_MS); }
  function autoQuiet() {
    if (!panel) return;
    clearTimeout(rollTimer);
    raceToken++;            // silence any generation in flight
    closeUserReactPicker();
    if (listening) {        // flip the listen-in button back off
      stopListening();
      const btn = panel.querySelector(".br-listen");
      if (btn) { btn.classList.remove("on"); const l = btn.querySelector("span"); if (l) l.textContent = "listen in"; }
    }
    const hint = document.createElement("div");
    hint.className = "br-hint";
    hint.textContent = "the break room went quiet. (say something or tap listen in to jump back on.)";
    body().appendChild(hint);
    body().scrollTop = body().scrollHeight;
  }

  // ---- "listen in": one-way TTS eavesdropping. The user never gets thrown
  // back into a conversation. The realtime feel is an illusion: when listening
  // we generate lines SILENTLY (no DOM render) up to MAX_AHEAD ahead and
  // prefetch their audio, then REVEAL each message on screen only when its audio
  // actually plays. So what you see stays in sync with what you hear, while text
  // + audio buffer freely in the background. ----
  const MAX_AHEAD = 10;
  let listening = false;
  let pending = [];        // {who, text, audio:Promise<Audio|null>} generated, not shown yet
  let genBusy = false;     // a silent generation round is in flight
  let revealing = false;   // a reveal+play cycle is running
  let curAudio = null;     // the audio element currently playing
  let typeTimer = null;    // the listen-in typewriter reveal interval
  const BR_VOICE = { fernando: "whackgpt", carol: "harriet", jacob: "haruto", daddy: "daddy", marvin: "marvin" };

  // Candidates for the next line (same rule as the visible roll): follow a
  // named person, else anyone but the last speaker.
  function nextCands() {
    const last = lines[lines.length - 1];
    let cands;
    if (last && last.who !== "you") {
      const named = mentionedIn(last.text);
      cands = named && named !== last.who ? [named]
        : Object.keys(CAST).filter(function (w) { return w !== last.who; });
    } else {
      cands = Object.keys(CAST);
    }
    return shuffle(cands);
  }

  // Generation: keep the buffer filled up to MAX_AHEAD, generating lines
  // SILENTLY (no render). Text can run far ahead; audio is primed only for the
  // front of the buffer (see primeAudio) so we don't fire 10 TTS jobs at once.
  function genPump() {
    if (!listening || genBusy || pending.length >= MAX_AHEAD) return;
    genBusy = true;
    race(nextCands(), "line", true).then(function (r) {
      genBusy = false;
      if (!listening) return;
      if (r && r.t) {
        pending.push({ who: r.who, text: r.t, audio: null });
        primeAudio();
        revealLoop();
        genPump(); // keep filling
      } else {
        // the line was rejected (echo/dupe) or failed - back off, then retry
        // so a stuck model can't hammer the endpoint in a tight loop
        setTimeout(genPump, 400);
      }
    });
  }

  // Start the TTS fetch for the front couple of buffered lines, so the next
  // clip to play is ready without prefetching the whole backlog.
  function primeAudio() {
    for (let i = 0; i < pending.length && i < 2; i++) {
      if (!pending[i].audio) {
        pending[i].audio = prefetchSpeech(pending[i].text, BR_VOICE[pending[i].who] || "whackgpt");
      }
    }
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // The break-room's own soundtrack, running the whole time you're listening:
  // breakroom/001-037.opus. It's a continuous bed, NOT a dead-zone filler - it
  // keeps playing under the room and just DUCKS way down whenever a character is
  // talking, then rises back up in the gaps between lines.
  //
  // Its own radio, separate from the voice-call hold jazz. Starts on a random
  // track, then plays through in order, wrapping; a track that ends rolls into
  // the next. One reused <audio>, so the first tap's autoplay unlock keeps
  // applying. Volume changes fade so the duck/rise isn't jarring.
  const BR_TRACKS = 57, BR_VOLUME = 0.3, BR_DUCK = 0.07, BR_FADE_MS = 450;
  let brAudio = null, brOn = false, brLast = 0, brFade = null;

  function brTrackNext() {
    const n = brLast ? (brLast % BR_TRACKS) + 1 : 1 + Math.floor(Math.random() * BR_TRACKS);
    brLast = n;
    brAudio.src = "breakroom/" + String(n).padStart(3, "0") + ".opus";
    brAudio.play().catch(function (e) { console.log("[breakroom] play blocked", e); });
  }

  // One fade at a time: starting a fade cancels whichever one is running.
  function brFadeTo(to) {
    if (!brAudio) return;
    clearInterval(brFade);
    const from = brAudio.volume, t0 = Date.now();
    brFade = setInterval(function () {
      if (!brAudio) { clearInterval(brFade); brFade = null; return; }
      const k = Math.min(1, (Date.now() - t0) / BR_FADE_MS);
      brAudio.volume = from + (to - from) * k;
      if (k >= 1) { clearInterval(brFade); brFade = null; }
    }, 25);
  }

  // Bed up to full - between lines, and to get it going the first time.
  function brHoldOn() {
    try {
      if (!brAudio) {
        brAudio = new Audio();
        brAudio.volume = BR_VOLUME;
        brAudio.onended = function () { if (brOn) brTrackNext(); };
      }
      brOn = true;
      if (!brAudio.src || brAudio.ended) brTrackNext();
      else if (brAudio.paused) brAudio.play().catch(function (e) { console.log("[breakroom] play blocked", e); });
      brFadeTo(BR_VOLUME);
    } catch (e) {}
  }

  // Duck way down while a voice talks - keep playing, don't stop.
  function brDuck() {
    try { if (brAudio && brOn) brFadeTo(BR_DUCK); } catch (e) {}
  }

  // Stop entirely - leaving the room / stopping the listen-in.
  function brHoldOff() {
    brOn = false;
    clearInterval(brFade); brFade = null;
    try { if (brAudio) brAudio.pause(); } catch (e) {}
  }

  // Reveal: ONE strictly-serial consumer loop. It shows a buffered line and
  // plays its audio, then AWAITS that clip finishing before it touches the next
  // one - so two voices can never sound at once. The `revealing` guard means
  // only one loop ever runs no matter how many times it's kicked.
  async function revealLoop() {
    if (revealing) return;
    revealing = true;
    while (listening) {
      if (!pending.length) { brHoldOn(); await sleep(100); continue; } // gap: bed back up
      const item = pending.shift();
      if (!item.audio) item.audio = prefetchSpeech(item.text, BR_VOICE[item.who] || "whackgpt");
      primeAudio(); // prime the new front of the buffer
      genPump();    // one consumed - top the buffer back up
      const holdTimer = setTimeout(brHoldOn, 250); // slow fetch -> raise the bed while we wait
      let audio = null;
      try { audio = await item.audio; } catch (e) { audio = null; }
      clearTimeout(holdTimer);
      if (!listening) break;
      brDuck(); // a voice is about to play - duck the bed way down, keep it rolling
      // belt-and-suspenders: nothing else may be sounding when this one starts
      if (curAudio) { try { curAudio.pause(); } catch (e) {} curAudio = null; }
      const windowMs = Math.min(6000, Math.max(1600, item.text.length * 45));
      showBufferedLine(item.who, item.text, windowMs);
      await new Promise(function (resolve) {
        if (!audio) { setTimeout(resolve, windowMs); return; }
        curAudio = playPrepared(audio, function () { curAudio = null; resolve(); });
      });
    }
    brHoldOff();
    revealing = false;
  }

  // Render one buffered line to the body (its transcript entry already exists
  // from the silent generation), then maybe let a coworker react to it.
  function showBufferedLine(who, text, ms) {
    const el = rowEl(who);
    body().scrollTop = body().scrollHeight;
    typeInto(el, text, ms); // animate the line in (UX) + render markdown at the end
    maybePeerReact(who);
  }

  function toggleListen() {
    armAutoQuiet();
    listening = !listening;
    const btn = panel && panel.querySelector(".br-listen");
    if (btn) {
      btn.classList.toggle("on", listening);
      const label = btn.querySelector("span");
      if (label) label.textContent = listening ? "listening" : "listen in";
    }
    if (listening) {
      clearTimeout(rollTimer); // the buffer drives now, not the idle roll
      pending = [];
      genBusy = false;
      revealing = false;
      brHoldOn(); // start the bed now, inside the tap (autoplay unlock)
      genPump();
      revealLoop();
    } else {
      stopListening();
      scheduleRoll(800); // resume the normal visible chatter
    }
  }

  function stopListening() {
    listening = false;
    pending = [];
    revealing = false;
    genBusy = false;
    clearInterval(typeTimer); typeTimer = null; // kill any in-flight typewriter
    if (curAudio) { try { curAudio.pause(); } catch (e) {} curAudio = null; }
    brHoldOff(); // stop the bed
  }

  function body() { return panel.querySelector(".br-body"); }

  function build() {
    panel = document.createElement("div");
    panel.className = "br-overlay";
    panel.innerHTML =
      '<div class="br-window">' +
        '<div class="br-titlebar">' +
          '<span class="br-logo">Staff <b>Break Room</b></span>' +
          '<button class="br-listen" title="Listen in on the break room">' +
            '<i class="fas fa-headphones"></i><span>listen in</span>' +
          '</button>' +
          '<button class="br-close" title="Close">&#10005;</button>' +
        '</div>' +
        '<div class="br-body"></div>' +
        '<div class="br-inputrow">' +
          '<input class="br-input" type="text" placeholder="say something... (they\'re on break)" />' +
        '</div>' +
      '</div>';
    document.body.appendChild(panel);
    panel.querySelector(".br-close").addEventListener("click", closeBreakRoom);
    panel.querySelector(".br-listen").addEventListener("click", toggleListen);
    panel.addEventListener("click", function (e) { if (e.target === panel) closeBreakRoom(); });
    const input = panel.querySelector(".br-input");
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        const t = input.value.trim();
        if (!t) return;
        input.value = "";
        userSpoke(t);
      }
    });
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // Render a spoken line's markdown inline (bold/italic/links) - no block
  // wrapping, since a break-room line is one or two sentences, not a document.
  function mdInline(t) {
    t = String(t || "");
    try {
      if (window.marked && marked.parseInline) return marked.parseInline(t);
      if (window.marked && marked.parse) return marked.parse(t);
    } catch (e) {}
    return esc(t);
  }

  // Typewriter reveal for a buffered listen-in line. The full line is already
  // known; this is purely UX so it streams in like the live chatter does. It
  // types plain text, then swaps in rendered markdown once the line lands. `ms`
  // is the rough spoken window so the type-out finishes a touch before the voice.
  function typeInto(el, text, ms) {
    clearInterval(typeTimer); typeTimer = null;
    text = String(text || "");
    const total = text.length;
    el.textContent = "";
    if (!total) return;
    const dur = ms && ms > 0 ? Math.max(700, ms * 0.85) : Math.min(5000, total * 34);
    const tick = 30;
    const step = Math.max(1, Math.ceil(total / (dur / tick)));
    let i = 0;
    typeTimer = setInterval(function () {
      i += step;
      if (i >= total) {
        el.innerHTML = mdInline(text);
        clearInterval(typeTimer); typeTimer = null;
      } else {
        el.textContent = text.slice(0, i);
      }
      body().scrollTop = body().scrollHeight;
    }, tick);
  }

  // The same markup the main chat uses for these speakers (see renderMessages
  // in script.js + the .message-harriet/.message-haruto/.message-daddy rules
  // in hangout.css), so a break-room line looks exactly like it would on a call.
  const CHAT_STYLE = {
    fernando: { cls: "message message-harriet message-fernando", name: "Fernando", img: "whack-face.avif" },
    carol: { cls: "message message-harriet message-harriet", name: "Carol · HR, Force Majeure", img: "harriet.avif" },
    jacob: { cls: "message message-harriet message-haruto", name: "Jacob · he/him, Force Majeure", img: "intern.avif" },
    daddy: { cls: "message message-harriet message-daddy", name: "Daddy", img: "daddy.avif" },
    marvin: { cls: "message message-harriet message-marvin", name: "Marvin · the boss's nephew", img: "marvin.avif" },
  };

  function rowEl(who) {
    // Creates the message row; returns the element that holds the text.
    const el = document.createElement("div");
    let textEl;
    if (who === "you") {
      // your own words are a plain user bubble
      el.className = "message message-user";
      el.innerHTML = '<div class="message-content"></div>';
      textEl = el.firstChild;
    } else {
      const s = CHAT_STYLE[who] || { cls: "message", name: who, img: "" };
      el.className = s.cls;
      el.innerHTML =
        '<img class="harriet-avatar" src="' + s.img + '" alt="">' +
        '<div class="harriet-body"><div class="harriet-name">' + esc(s.name) + "</div>" +
        '<div class="harriet-text"></div></div>';
      textEl = el.querySelector(".harriet-text");
      // tap one of their lines to drop your OWN reaction on it
      const bodyDiv = el.querySelector(".harriet-body");
      bodyDiv.classList.add("br-reactable");
      bodyDiv.addEventListener("click", function (ev) {
        if (ev.target.closest(".msg-reaction") || ev.target.closest(".br-react-picker")) return;
        openUserReactPicker(bodyDiv);
      });
    }
    body().appendChild(el);
    body().scrollTop = body().scrollHeight;
    return textEl;
  }

  function addLine(who, text) {
    lines.push({ who: who, text: text });
    rowEl(who).textContent = text;
    body().scrollTop = body().scrollHeight;
  }

  function showTyping(n) {
    hideTyping();
    typingEl = document.createElement("div");
    typingEl.className = "br-typing";
    typingEl.innerHTML = '<span class="br-dots"><i></i><i></i><i></i></span> ' +
      (n > 1 ? n + " people are typing..." : "someone is typing...");
    body().appendChild(typingEl);
    body().scrollTop = body().scrollHeight;
  }
  function hideTyping() {
    if (typingEl) { typingEl.remove(); typingEl = null; }
  }

  // One streamed line. handlers: onFirst(who), onTok(s), onDone(text),
  // onBad(). The stream is NDJSON: {t:"tok"|"done"|"bad"} lines.
  function streamLine(who, mode, handlers, signal) {
    fetch("/breakroom/line", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ who: who, mode: mode, transcript: lines.slice(-8) }),
      signal: signal,
    }).then(function (r) {
      if (!r.ok || !r.body) { handlers.onBad(); return; }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      const pump = function () {
        return reader.read().then(function (res) {
          if (res.done) { handlers.onBad(); return; }
          buf += dec.decode(res.value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) !== -1) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line) continue;
            let d;
            try { d = JSON.parse(line); } catch (e) { continue; }
            if (d.t === "tok") handlers.onTok(d.s);
            else if (d.t === "done") { handlers.onDone(d.text); return; }
            else if (d.t === "bad") { handlers.onBad(); return; }
          }
          return pump();
        });
      };
      return pump();
    }).catch(function () { handlers.onBad(); });
  }

  // Race, streamed: fire everyone in cands at once; the first stream to
  // produce a token claims the room - its tokens render live as they land and
  // the rest are cut off. Resolves {who, t} or null (nobody came back).
  function race(cands, mode, silent) {
    return new Promise(function (resolve) {
      const token = ++raceToken;
      let settled = false;
      let failed = 0;
      let claimant = null; // who has the floor (first to speak wins)
      const controllers = {};
      const textEls = {};
      let buf = "";
      if (!silent) showTyping(cands.length);
      const alive = function () { return !settled && token === raceToken; };
      const settle = function (v) {
        if (settled) return;
        settled = true;
        raceToken++; // silence every callback from this race
        hideTyping();
        Object.keys(controllers).forEach(function (w) {
          try { controllers[w].abort(); } catch (e) {}
        });
        resolve(v);
      };
      cands.forEach(function (who) {
        const ac = new AbortController();
        controllers[who] = ac;
        streamLine(who, mode, {
          onTok: function (s) {
            if (!alive()) return;
            if (claimant && claimant !== who) return; // someone else has the floor
            if (!claimant) {
              // first to speak claims the room: cut the rest off (+ render,
              // unless we're generating silently ahead for the listen-in buffer)
              claimant = who;
              if (!silent) textEls[who] = rowEl(who);
              lines.push({ who: who, text: "" });
              Object.keys(controllers).forEach(function (w) {
                if (w !== who) { try { controllers[w].abort(); } catch (e) {} }
              });
            }
            buf += s;
            if (!silent) {
              // reasoning models leak the chain-of-thought with a bare </think>
              // (no opening tag); show only what follows the last one so the
              // think tail never flashes mid-stream (server cleans the final line)
              const _ti = buf.lastIndexOf('</think>');
              textEls[who].textContent = _ti === -1 ? buf : buf.slice(_ti + 8);
              body().scrollTop = body().scrollHeight;
            }
          },
          onDone: function (text) {
            if (!alive()) return;
            if (claimant && claimant !== who) return; // not the one talking
            if (!claimant) {
              claimant = who;
              if (!silent) textEls[who] = rowEl(who);
              lines.push({ who: who, text: "" });
            }
            if (!silent) textEls[who].innerHTML = mdInline(text); // cleaned final line, markdown rendered
            if (lines.length && lines[lines.length - 1].who === who) {
              lines[lines.length - 1].text = text;
            }
            settle({ who: who, t: text });
          },
          onBad: function () {
            if (!alive()) return;
            if (claimant === who) {
              // the talker's line failed the server's checks - pull it, give up
              if (!silent && textEls[who]) textEls[who].parentElement.remove();
              if (lines.length && lines[lines.length - 1].who === who) lines.pop();
              settle(null);
              return;
            }
            failed++;
            if (failed >= cands.length) settle(null); // nobody can talk
          },
        }, ac.signal);
      });
      // safety net: if nobody answers, give up and let the caller reschedule
      setTimeout(function () { if (alive()) settle(null); }, 60000);
    });
  }

  function mentionedIn(text) {
    const t = " " + String(text || "").toLowerCase() + " ";
    for (const who in ALIASES) {
      for (const n of ALIASES[who]) {
        if (t.indexOf(" " + n + " ") !== -1 || t.indexOf(" " + n + ",") !== -1 ||
            t.indexOf(" " + n + ".") !== -1) return who;
      }
    }
    return null;
  }

  function scheduleRoll(ms) {
    clearTimeout(rollTimer);
    rollTimer = setTimeout(startRoll, ms === undefined ? 2500 + Math.random() * 4000 : ms);
  }

  // The break-room reaction set (same emojis as the chat react tool): the
  // Facebook ones + eggplant + skull. Characters drop these on each other.
  // {emoji, verb} - the verb is how the attribution reads ("Carol zombied this")
  var BR_REACTIONS = [
    { e: '👍', v: 'liked' }, { e: '❤️', v: 'loved' }, { e: '😆', v: 'laughed at' },
    { e: '😮', v: 'was shook by' }, { e: '😢', v: 'teared up at' }, { e: '😡', v: 'raged at' },
    { e: '🥰', v: 'cared about' }, { e: '🍆', v: 'eggplanted' }, { e: '💀', v: 'died at' },
    { e: '🧨', v: 'lit a firework for' }, { e: '🛸', v: 'abducted' }, { e: '😱', v: 'screamed at' },
    { e: '👮', v: 'cuffed' }, { e: '🚓', v: 'called the cops on' }, { e: '🧟', v: 'zombied' },
    { e: '🤖', v: 'beeped at' },
  ];
  var BR_NAMES = { fernando: 'Fernando', jacob: 'Jacob', carol: 'Carol', daddy: 'Daddy', you: 'You' };

  // The quick set you get when you tap one of their lines to react. Like is
  // first (it's the headline), then the rest of the room's usual palette.
  var BR_USER_REACTS = [
    { e: '👍', v: 'liked' }, { e: '❤️', v: 'loved' }, { e: '😆', v: 'laughed at' },
    { e: '😮', v: 'was shook by' }, { e: '😢', v: 'teared up at' }, { e: '😡', v: 'raged at' },
    { e: '💀', v: 'died at' }, { e: '🍆', v: 'eggplanted' },
  ];
  var _brPicker = null, _brPickerClose = null;

  function closeUserReactPicker() {
    if (_brPicker) { _brPicker.remove(); _brPicker = null; }
    if (_brPickerClose) { document.removeEventListener('click', _brPickerClose, true); _brPickerClose = null; }
  }

  // Tap a line -> a little row of emoji. Pick one and it lands as YOUR reaction
  // ("You liked this"); tap the same one again to take it back.
  function openUserReactPicker(bodyEl) {
    if (_brPicker && _brPicker._owner === bodyEl) { closeUserReactPicker(); return; }
    closeUserReactPicker();
    const pick = document.createElement('div');
    pick.className = 'br-react-picker';
    pick._owner = bodyEl;
    _brPicker = pick;
    BR_USER_REACTS.forEach(function (rx) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'br-react-opt';
      b.textContent = rx.e;
      b.title = rx.v;
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        dropUserReaction(bodyEl, rx);
        closeUserReactPicker();
      });
      pick.appendChild(b);
    });
    bodyEl.appendChild(pick);
    // close on the next click anywhere else
    _brPickerClose = function (ev) {
      if (!ev.target.closest('.br-react-picker')) closeUserReactPicker();
    };
    setTimeout(function () { document.addEventListener('click', _brPickerClose, true); }, 0);
  }

  // Your reaction is just a break reaction attributed to "you" - with a toggle:
  // tapping the one you already picked removes it.
  function dropUserReaction(bodyEl, rx) {
    const cur = bodyEl.querySelector(':scope > .msg-reaction');
    if (cur && cur.textContent === rx.e && (cur.title || '').indexOf('You ') === 0) {
      cur.remove();
      const who = bodyEl.querySelector(':scope > .br-react-who');
      if (who) who.remove();
      return;
    }
    dropBreakReaction(bodyEl, 'you', rx);
  }

  function dropBreakReaction(bodyEl, reactor, rx) {
    if (!bodyEl) return;
    bodyEl.classList.add('br-reactable');
    const old = bodyEl.querySelector(':scope > .msg-reaction');
    if (old) old.remove();
    const whoLbl = bodyEl.querySelector(':scope > .br-react-who');
    if (whoLbl) whoLbl.remove();
    const b = document.createElement('span');
    b.className = 'msg-reaction';
    b.textContent = rx.e;
    const attribution = (BR_NAMES[reactor] || reactor) + ' ' + rx.v + ' this';
    b.title = attribution; // hover / long-press
    b.addEventListener('click', function (ev) {
      ev.stopPropagation();
      showReactWho(bodyEl, attribution);
    });
    bodyEl.appendChild(b);
    void b.offsetWidth;
    b.classList.add('pop');
  }

  // Click a reaction -> a little "Fernando liked this" label pops up (toggles).
  function showReactWho(bodyEl, text) {
    const open = bodyEl.querySelector(':scope > .br-react-who');
    if (open) { open.remove(); return; }
    const lbl = document.createElement('div');
    lbl.className = 'br-react-who';
    lbl.textContent = text;
    bodyEl.appendChild(lbl);
    setTimeout(function () { if (lbl.parentNode) lbl.remove(); }, 2800);
  }

  // After a line lands, a coworker (never the speaker) might react to it.
  function maybePeerReact(speaker) {
    if (Math.random() > 0.4) return;
    const rows = body().querySelectorAll('.harriet-body');
    const target = rows[rows.length - 1];
    if (!target) return;
    const reactors = Object.keys(CAST).filter(function (w) { return w !== speaker; });
    const reactor = reactors[Math.floor(Math.random() * reactors.length)];
    const rx = BR_REACTIONS[Math.floor(Math.random() * BR_REACTIONS.length)];
    setTimeout(function () { if (panel) dropBreakReaction(target, reactor, rx); }, 500 + Math.random() * 900);
  }

  async function startRoll() {
    if (!panel || listening) return; // while listening, genPump drives instead
    const last = lines[lines.length - 1];
    let cands;
    if (last && last.who !== "you") {
      const named = mentionedIn(last.text);
      cands = named && named !== last.who
        ? [named] // named specifically: they get the next word
        : Object.keys(CAST).filter(function (w) { return w !== last.who; });
    } else {
      cands = Object.keys(CAST);
    }
    shuffle(cands);
    // the race renders the winner's row itself (streamed) - don't add it again
    const r = await race(cands, "line");
    if (!panel) return;
    maybePeerReact(r && r.who); // a coworker might slap a reaction on what was just said
    scheduleRoll(); // (never reached while listening - startRoll bails up top)
  }

  async function userSpoke(text) {
    if (!panel) return;
    armAutoQuiet();
    clearTimeout(rollTimer);
    raceToken++; // silence any in-flight roll
    hideTyping();
    addLine("you", text);
    // 1) someone brushes you off (the race renders their row itself)
    const brush = await race(Object.keys(CAST), "refuse");
    if (!panel) return;
    // 2) a coworker reacts to the interruption - never the one who just spoke
    // (brush can resolve null if its line failed checks, so also exclude
    // whoever actually holds the last line, so the brush-off isn't echoed)
    const lastWho = lines.length ? lines[lines.length - 1].who : null;
    const others = shuffle(Object.keys(CAST).filter(function (w) {
      return w !== lastWho && (!brush || brush.who !== w);
    })).slice(0, 2);
    await race(others, "react");
    if (!panel) return;
    // 3) the room carries on
    scheduleRoll(1500 + Math.random() * 2000);
  }

  function openBreakRoom() {
    if (!panel) build();
    lines = [];
    raceToken++;
    body().innerHTML = "";
    hideTyping();
    const hint = document.createElement("div");
    hint.className = "br-hint";
    hint.textContent = "you're leaning in the doorway. they haven't noticed you yet.";
    body().appendChild(hint);
    scheduleRoll(400);
    armAutoQuiet();
  }

  function closeBreakRoom() {
    clearTimeout(rollTimer);
    clearTimeout(quietTimer);
    raceToken++;
    closeUserReactPicker();
    stopListening(); // cut the audio + clear the pipeline
    if (panel) { panel.remove(); panel = null; }
    lines = [];
  }

  window.openBreakRoom = openBreakRoom;

  document.addEventListener("DOMContentLoaded", function () {
    // The entry point: the welcome image. Delegated, because clearMessages()
    // rebuilds the welcome screen dynamically.
    document.addEventListener("click", function (e) {
      const el = e.target && e.target.closest ? e.target.closest(".welcome-logo") : null;
      if (el) { e.preventDefault(); openBreakRoom(); }
    });
  });
})();