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
  };
  const ALIASES = {
    fernando: ["fernando"],
    jacob: ["jacob"],
    carol: ["carol", "harriet"],
    daddy: ["daddy"],
  };

  let panel = null;
  let lines = [];          // {who: castKey|"you", text}
  let rollTimer = null;
  let raceToken = 0;       // stale races post nothing
  let typingEl = null;

  // ---- "listen in": one-way TTS eavesdropping. The user never gets thrown
  // back into a conversation - we just read each line aloud in that character's
  // voice. Pipelined: the moment one line's TTS request goes out, the next
  // generation round fires so the next audio is queued before this one ends. ----
  let listening = false;
  let speakQ = [];         // {who, text} generated, awaiting audio prefetch
  let audioQ = [];         // Promise<Audio|null>, prefetched in order
  let speaking = false;    // an utterance is currently playing
  let curAudio = null;     // the audio element currently playing
  const BR_VOICE = { fernando: "whackgpt", carol: "harriet", jacob: "haruto", daddy: "daddy" };

  // how far ahead we keep the pipeline: text generated + audio prefetched +
  // the one playing
  function bufferedAhead() { return speakQ.length + audioQ.length + (speaking ? 1 : 0); }

  // Generation side: it's one listener, so there's no reason to race ahead -
  // keep just ONE line in the pipe past the one playing (enough for its audio
  // to be prefetched before the current clip ends). That caps bufferedAhead at
  // 2 (the playing clip + one on deck), so text never runs many comments ahead.
  function drivePipeline() {
    if (!listening || bufferedAhead() >= 2) return;
    scheduleRoll(150);
  }

  // A finished line enters the pipeline: it will be prefetched, then played.
  function enqueueSpeak(who, text) {
    if (!listening || !text || who === "you") return;
    speakQ.push({ who: who, text: text });
    fillAudio();
  }

  // Keep exactly ONE clip prefetched/ready on deck, so the next line's audio is
  // in hand before the current one ends - without stockpiling a backlog.
  function fillAudio() {
    while (listening && audioQ.length < 1 && speakQ.length) {
      const item = speakQ.shift();
      audioQ.push(prefetchSpeech(item.text, BR_VOICE[item.who] || "whackgpt"));
    }
    pumpSpeak();
  }

  // Playback side: play the next ready clip; the moment it starts, pull more
  // audio and kick the next generation round so nothing stalls.
  function pumpSpeak() {
    if (speaking || !listening || !audioQ.length) return;
    speaking = true;
    const p = audioQ.shift();
    fillAudio();      // top the prefetch buffer back up
    drivePipeline();  // and generate another line to stay ahead
    Promise.resolve(p).then((audio) => {
      if (!listening) return; // stopped while fetching
      curAudio = playPrepared(audio, () => {
        curAudio = null;
        speaking = false;
        fillAudio();
        pumpSpeak();
        drivePipeline();
      });
    });
  }

  function toggleListen() {
    listening = !listening;
    const btn = panel && panel.querySelector(".br-listen");
    if (btn) {
      btn.classList.toggle("on", listening);
      const label = btn.querySelector("span");
      if (label) label.textContent = listening ? "listening" : "listen in";
    }
    if (listening) {
      drivePipeline(); // start generating + speaking right away
    } else {
      stopListening();
    }
  }

  function stopListening() {
    listening = false;
    speakQ = [];
    audioQ = [];
    speaking = false;
    if (curAudio) { try { curAudio.pause(); } catch (e) {} curAudio = null; }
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

  // The same markup the main chat uses for these speakers (see renderMessages
  // in script.js + the .message-harriet/.message-haruto/.message-daddy rules
  // in hangout.css), so a break-room line looks exactly like it would on a call.
  const CHAT_STYLE = {
    fernando: { cls: "message message-harriet message-fernando", name: "Fernando", img: "whack-face.avif" },
    carol: { cls: "message message-harriet message-harriet", name: "Carol · HR, Force Majeure", img: "harriet.avif" },
    jacob: { cls: "message message-harriet message-haruto", name: "Jacob · he/him, Force Majeure", img: "intern.avif" },
    daddy: { cls: "message message-harriet message-daddy", name: "Daddy", img: "daddy.avif" },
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
  function race(cands, mode) {
    return new Promise(function (resolve) {
      const token = ++raceToken;
      let settled = false;
      let failed = 0;
      let claimant = null; // who has the floor (first to speak wins)
      const controllers = {};
      const textEls = {};
      let buf = "";
      showTyping(cands.length);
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
              // first to speak claims the room: render them, cut the rest off
              claimant = who;
              textEls[who] = rowEl(who);
              lines.push({ who: who, text: "" });
              Object.keys(controllers).forEach(function (w) {
                if (w !== who) { try { controllers[w].abort(); } catch (e) {} }
              });
            }
            buf += s;
            // reasoning models leak the chain-of-thought with a bare </think>
            // (no opening tag); show only what follows the last one so the
            // think tail never flashes mid-stream (server cleans the final line)
            const _ti = buf.lastIndexOf('</think>');
            textEls[who].textContent = _ti === -1 ? buf : buf.slice(_ti + 8);
            body().scrollTop = body().scrollHeight;
          },
          onDone: function (text) {
            if (!alive()) return;
            if (claimant && claimant !== who) return; // not the one talking
            if (!claimant) {
              claimant = who;
              textEls[who] = rowEl(who);
              lines.push({ who: who, text: "" });
            }
            textEls[who].textContent = text; // the cleaned final line
            if (lines.length && lines[lines.length - 1].who === who) {
              lines[lines.length - 1].text = text;
            }
            enqueueSpeak(who, text); // listen-in: read it aloud (no-op if off)
            settle({ who: who, t: text });
          },
          onBad: function () {
            if (!alive()) return;
            if (claimant === who) {
              // the talker's line failed the server's checks - pull it, give up
              if (textEls[who]) textEls[who].parentElement.remove();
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
  var BR_REACTIONS = ['👍', '❤️', '😆', '😮',
    '😢', '😡', '🥰', '🍆', '💀',
    '🧨', '🛸', '😱', '👮', '🚓',
    '🧟', '🤖'];

  function dropBreakReaction(bodyEl) {
    if (!bodyEl) return;
    bodyEl.classList.add('br-reactable');
    const old = bodyEl.querySelector(':scope > .msg-reaction');
    if (old) old.remove();
    const b = document.createElement('span');
    b.className = 'msg-reaction';
    b.textContent = BR_REACTIONS[Math.floor(Math.random() * BR_REACTIONS.length)];
    bodyEl.appendChild(b);
    void b.offsetWidth;
    b.classList.add('pop');
  }

  // After a line lands, a coworker might react to it (a random emoji on the
  // just-said line) - the model's characters needling each other.
  function maybePeerReact() {
    if (Math.random() > 0.4) return;
    const rows = body().querySelectorAll('.harriet-body');
    const target = rows[rows.length - 1];
    if (!target) return;
    setTimeout(function () { if (panel) dropBreakReaction(target); }, 500 + Math.random() * 900);
  }

  async function startRoll() {
    if (!panel) return;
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
    await race(cands, "line");
    if (!panel) return;
    maybePeerReact(); // a coworker might slap a reaction on what was just said
    // while listening, the pipeline (drivePipeline) paces generation to the
    // audio; otherwise use the normal idle cadence
    if (listening) drivePipeline(); else scheduleRoll();
  }

  async function userSpoke(text) {
    if (!panel) return;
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
  }

  function closeBreakRoom() {
    clearTimeout(rollTimer);
    raceToken++;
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