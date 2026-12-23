/* Client chats: voice notes, sounds and voice calls, shared by the client page (/chat/) and admin → Chats.
   Calls are WebRTC audio, peer to peer. The offer and answer go through /api/cchat (complete SDP, no trickle ICE),
   so no socket server is needed. window.WPMedia = { record, ring, beep, unlock, Call }. */
(function () {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  const audio = () => { try { if (!ctx && AC) ctx = new AC(); if (ctx && ctx.state === "suspended") ctx.resume(); } catch (e) {} return ctx; };
  // Browsers only allow sound after a tap or click on the page.
  const unlock = () => audio();
  ["pointerdown", "keydown", "touchstart"].forEach((e) => document.addEventListener(e, unlock, { passive: true }));

  function tone(freq, start, dur, vol) {
    const c = audio(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + start;
    o.type = "sine"; o.frequency.value = freq; o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.linearRampToValueAtTime(0, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
  }
  const beep = () => { tone(880, 0, 0.12, 0.12); tone(1320, 0.14, 0.16, 0.1); };
  let ringIv = null;
  // kind "in": a phone-style ring for an incoming call; "out": a soft tone while the other side's phone rings.
  function ring(on, kind) {
    clearInterval(ringIv); ringIv = null;
    if (!on) { if (navigator.vibrate) navigator.vibrate(0); return; }
    const play = () => {
      if (kind === "out") { tone(440, 0, 0.9, 0.05); tone(480, 0, 0.9, 0.05); }
      else { for (let i = 0; i < 2; i++) { tone(1046, i * 0.45, 0.18, 0.13); tone(1318, i * 0.45 + 0.2, 0.18, 0.11); } if (navigator.vibrate) navigator.vibrate([400, 200, 400]); }
    };
    play(); ringIv = setInterval(play, kind === "out" ? 3000 : 2200);
  }

  const micError = (e) => e && (e.name === "NotAllowedError" || e.name === "SecurityError")
    ? "Allow the microphone for this page (tap the lock or the camera icon by the address bar), then try again."
    : e && e.name === "NotFoundError" ? "No microphone was found on this device." : "Couldn't use the microphone on this device.";
  const mic = () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(Object.assign(new Error("This browser can't record audio. Try Chrome or Safari."), { friendly: true }));
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .catch((e) => { throw Object.assign(new Error(micError(e)), { friendly: true }); });
  };

  /* ---------- voice notes ---------- */
  // Returns { stop() → Promise<{ blob, secs }>, cancel() }. Stops by itself at max seconds.
  async function record({ max = 300, onTick, onAuto } = {}) {
    if (!window.MediaRecorder) throw new Error("This browser can't record voice notes. Try Chrome or Safari.");
    const stream = await mic();
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined);
    const parts = [], t0 = Date.now(); let done = null, cancelled = false;
    rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    const finished = new Promise((res) => (done = res));
    rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); clearInterval(iv); done(cancelled ? null : { blob: new Blob(parts, { type: rec.mimeType || type || "audio/webm" }), secs: Math.max(1, Math.round((Date.now() - t0) / 1000)) }); };
    const iv = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); if (onTick) onTick(s); if (s >= max && rec.state === "recording") { rec.stop(); if (onAuto) onAuto(); } }, 250);
    rec.start(1000);
    return { stop: () => { if (rec.state === "recording") rec.stop(); return finished; }, cancel: () => { cancelled = true; if (rec.state === "recording") rec.stop(); }, finished };
  }

  /* ---------- voice calls ---------- */
  const gathered = (pc, ms) => new Promise((res) => {
    if (pc.iceGatheringState === "complete") return res();
    const t = setTimeout(res, ms);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); } });
  });
  const ENDED = { ended: 1, missed: 1, declined: 1 };
  // opts: post(body) → json, poll(callId) → call|null, ice() → iceServers, audioEl, onChange(state, info)
  // States: idle, calling (their phone rings), incoming, connecting, active, then back to idle.
  class Call {
    constructor(o) { Object.assign(this, o); this.state = "idle"; this.id = null; this.ctx = null; }
    // The screen stays on during a call: a phone that locks itself can stop the page and end the call.
    async awake(on) {
      try {
        if (on && !this.lock && navigator.wakeLock) { this.lock = await navigator.wakeLock.request("screen"); if (this.state === "idle") this.awake(false); }
        else if (!on && this.lock) { const l = this.lock; this.lock = null; await l.release(); }
      } catch (e) {}
    }
    set(state, info) { this.state = state; this.awake(state !== "idle"); if (this.onChange) this.onChange(state, info || {}); }
    async peer() {
      this.stream = await mic();
      const servers = await this.ice().catch(() => [{ urls: "stun:stun.l.google.com:19302" }]);
      const pc = this.pc = new RTCPeerConnection({ iceServers: servers });
      this.stream.getTracks().forEach((t) => pc.addTrack(t, this.stream));
      pc.ontrack = (e) => { this.audioEl.srcObject = e.streams[0]; const p = this.audioEl.play(); if (p && p.catch) p.catch(() => {}); };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        if (s === "connected") { clearTimeout(this.dropT); if (this.state !== "active") { this.t0 = Date.now(); ring(false); this.set("active"); } }
        else if (s === "failed") this.hangup("We couldn't connect the call. One of the networks may be blocking calls. Try again, or send a voice note.");
        else if (s === "disconnected") { clearTimeout(this.dropT); this.dropT = setTimeout(() => { if (pc.connectionState !== "connected") this.hangup("The call dropped."); }, 9000); }
      };
      return pc;
    }
    async start(ctx) {
      if (this.state !== "idle") return;
      this.ctx = ctx; this.dir = "out"; this.set("calling", { note: "Starting the call…" });
      try {
        const pc = await this.peer();
        await pc.setLocalDescription(await pc.createOffer({ offerToReceiveAudio: true }));
        await gathered(pc, 4500);
        const r = await this.post({ action: "start", sdp: pc.localDescription.sdp });
        if (!r.ok) {
          this.cleanup();
          if (r.incoming) return this.observe(r.incoming, ctx);
          return this.set("idle", { error: r.error || "Couldn't start the call." });
        }
        this.id = r.call.id; ring(true, "out"); this.set("calling", { note: "Ringing…" }); this.loop();
      } catch (e) { this.cleanup(); this.set("idle", { error: e.friendly ? e.message : "Couldn't start the call. " + (e.message || "") }); }
    }
    // Feed it the call from every poll: rings for a new incoming call and stops ringing if the caller hangs up first.
    observe(call, ctx) {
      if (this.state === "idle" && call && call.state === "ringing" && call.offer && call.id !== this.lastId) {
        this.id = this.lastId = call.id; this.offer = call.offer; this.ctx = ctx; this.dir = "in";
        ring(true, "in"); this.set("incoming");
      } else if (this.state === "incoming" && (!call || call.id !== this.id || call.state !== "ringing")) this.cleanup("They hung up.");
    }
    async accept() {
      if (this.state !== "incoming") return;
      ring(false); this.set("connecting", { note: "Connecting…" });
      try {
        const pc = await this.peer();
        await pc.setRemoteDescription({ type: "offer", sdp: this.offer });
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc, 4500);
        const r = await this.post({ action: "answer", id: this.id, sdp: pc.localDescription.sdp });
        if (!r.ok) return this.cleanup(r.error || "That call has ended.");
        this.loop();
      } catch (e) { const id = this.id; this.cleanup(e.friendly ? e.message : "Couldn't answer the call."); this.post({ action: "end", id }).catch(() => {}); }
    }
    decline() { if (this.state !== "incoming") return; const id = this.id; this.cleanup(); this.post({ action: "decline", id }).catch(() => {}); }
    hangup(msg) { const id = this.id; if (id) this.post({ action: "end", id }).catch(() => {}); this.cleanup(msg); }
    mute(on) { this.muted = on; if (this.stream) this.stream.getAudioTracks().forEach((t) => (t.enabled = !on)); }
    loop() {
      clearTimeout(this.loopT);
      const tick = async () => {
        if (!this.id || this.state === "idle") return;
        try {
          const c = await this.poll(this.id);
          if (!c || c.id !== this.id || ENDED[c.state]) {
            return this.cleanup(this.dir === "out" && this.state === "calling" ? (c && c.state === "declined" ? "They declined the call." : "No answer.") : "Call ended.");
          }
          if (this.dir === "out" && c.state === "active" && c.answer && !this.answered) {
            this.answered = true; ring(false); this.set("connecting", { note: "Connecting…" });
            await this.pc.setRemoteDescription({ type: "answer", sdp: c.answer });
          }
        } catch (e) { /* keep trying; the network may blip */ }
        this.loopT = setTimeout(tick, 1500);
      };
      this.loopT = setTimeout(tick, 1200);
    }
    cleanup(msg) {
      ring(false); clearTimeout(this.loopT); clearTimeout(this.dropT);
      try { if (this.pc) this.pc.close(); } catch (e) {}
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      if (this.audioEl) this.audioEl.srcObject = null;
      const secs = this.t0 ? Math.round((Date.now() - this.t0) / 1000) : 0;
      this.pc = this.stream = null; this.id = null; this.offer = null; this.answered = false; this.t0 = 0; this.muted = false;
      if (this.state !== "idle" || msg) this.set("idle", { ended: msg || "Call ended.", secs });
    }
    elapsed() { return this.t0 ? Math.floor((Date.now() - this.t0) / 1000) : 0; }
  }
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  window.WPMedia = { record, ring, beep, unlock, Call, fmt, canCall: !!(window.RTCPeerConnection && navigator.mediaDevices) };
})();
