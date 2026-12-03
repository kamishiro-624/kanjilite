/* Mic. A thin wrapper around the browser's own speech recognition (SpeechRecognition, or webkitSpeechRecognition in
   Chrome, Edge and Safari). Firefox has neither, so Mic.supported is false there and the app offers no voice option.
   The browser does the listening: in most browsers the audio goes to the browser maker's service to be turned into
   text, which is why voice answers are off until you turn them on.

   Mic.create({ onHeard(alternatives, isFinal), onState('starting' | 'listening' | 'idle'), onError(code) }) gives
   { start(lang), stop(), resume(), active }. A listen is kept going across the pauses the browser ends it at, and
   gives up (onError) when the browser refuses or keeps ending it straight away. */
(function (root) {
  'use strict';
  const Ctor = root.SpeechRecognition || root.webkitSpeechRecognition;
  const supported = !!Ctor && root.isSecureContext !== false;
  const MAX_ALTERNATIVES = 3;

  function create(h) {
    let rec = null, gen = 0, lang = 'en-US', wanted = false, quick = 0, startedAt = 0, timer = 0;

    function open() {
      if (!wanted || rec) return;
      if (document.visibilityState === 'hidden') return; // picked up again by resume() when the page is shown
      const my = ++gen;
      const r = new Ctor();
      r.lang = lang;
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = MAX_ALTERNATIVES;
      rec = r;
      startedAt = Date.now();
      h.onState('starting');
      r.onaudiostart = r.onsoundstart = () => { if (my === gen) h.onState('listening'); };
      r.onresult = (e) => {
        if (my !== gen) return;
        // Only the newest phrase is judged, never the whole list: some phones repeat earlier phrases in it.
        const res = e.results && e.results[e.results.length - 1];
        if (!res) return;
        const alts = [];
        for (let i = 0; i < res.length; i++) {
          const t = String(res[i].transcript || '').trim();
          if (t && !alts.includes(t)) alts.push(t);
        }
        if (alts.length) h.onHeard(alts, !!res.isFinal);
      };
      r.onerror = (e) => {
        if (my !== gen) return;
        const code = (e && e.error) || 'error';
        if (code === 'no-speech' || code === 'aborted') return; // how a quiet listen ends; onend starts the next one
        wanted = false;
        h.onError(code);
      };
      r.onend = () => {
        if (my !== gen) return;
        rec = null;
        if (!wanted) { h.onState('idle'); return; }
        // Browsers end a listen after some silence: start another. If they keep ending it at once, give up.
        quick = Date.now() - startedAt < 1500 ? quick + 1 : 0;
        if (quick >= 4) { wanted = false; h.onState('idle'); h.onError('unstable'); return; }
        timer = setTimeout(open, quick ? 400 : 0);
      };
      try {
        r.start();
      } catch (err) {
        rec = null; wanted = false;
        h.onState('idle');
        h.onError('start-failed');
      }
    }

    function halt() {
      wanted = false;
      clearTimeout(timer);
      gen++; // anything the old recogniser still reports is ignored
      if (rec) { try { rec.abort(); } catch (e) { /* already stopped */ } rec = null; }
    }

    return {
      /** Listen for `l` (a language tag such as 'en-US' or 'ja-JP'), replacing any listen already running. */
      start(l) { halt(); lang = l || lang; wanted = true; quick = 0; open(); },
      stop() { halt(); h.onState('idle'); },
      /** The page came back to the front: browsers stop listening in the background. */
      resume() { if (wanted && !rec) { quick = 0; open(); } },
      get active() { return wanted; },
    };
  }

  root.Mic = { supported, create };
})(window);
