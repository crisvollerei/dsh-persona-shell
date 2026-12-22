    // Use the configured DSH service only. A capability read never starts speech.
    function ReportBriefSpeech({ source, answer }) {
      const [provider, setProvider] = React.useState(null);
      const [phase, setPhase] = React.useState('idle');
      const playback = React.useRef(null);
      const lookup = React.useRef(null);
      function release() {
        lookup.current?.abort();
        lookup.current = null;
        const job = playback.current;
        if (!job) return;
        playback.current = null;
        job.abort.abort();
        try { job.node?.stop(); } catch { /* already ended */ }
        void job.audio.close().catch(() => {});
      }
      async function readVoice(confirm) {
        if (lookup.current || playback.current) return;
        const abort = lookup.current = new AbortController();
        if (confirm) setPhase('checking');
        try {
          const response = await fetch(ROUTE + '/report-speech', { signal: abort.signal, cache:'no-store' });
          const next = response.ok && (await response.json())?.provider;
          if (abort.signal.aborted) return;
          if (!(next?.maxCharacters >= answer.result.summary.text.length)) throw Error();
          setProvider(next);
          if (confirm) setPhase('confirm');
        } catch {
          if (confirm && !abort.signal.aborted) setPhase('error');
        } finally {
          if (lookup.current === abort) lookup.current = null;
        }
      }
      useLayoutEffect(() => {
        if (typeof window.AudioContext !== 'function') return;
        void readVoice(false);
        return release;
      }, []);
      async function play() {
        if (playback.current) return;
        let job;
        try {
          job = { abort: new AbortController(), audio: new window.AudioContext() };
          playback.current = job;
          setPhase('loading');
          await job.audio.resume();
          if (playback.current !== job) return;
          const response = await fetch(ROUTE + '/report-speech', {
            method: 'POST', headers: { 'content-type': 'application/json' }, signal: job.abort.signal,
            body: JSON.stringify({ sessionId:source.sessionId, seq:source.seq, sourceHash:source.hash, requestId:answer.revision, provider }),
          });
          if (!response.ok || response.headers.get('content-type') !== 'application/octet-stream') throw Error();
          const data = new DataView(await response.arrayBuffer());
          if (playback.current !== job) return;
          const buffer = job.audio.createBuffer(1, data.byteLength / 2, provider.sampleRate);
          const samples = buffer.getChannelData(0);
          for (let i = 0; i < samples.length; i++) samples[i] = data.getInt16(i * 2, true) / 32768;
          const node = job.node = job.audio.createBufferSource();
          node.buffer = buffer;
          node.connect(job.audio.destination);
          node.onended = () => { if (playback.current === job) stop(); };
          node.start();
          setPhase('playing');
        } catch {
          if (!job || playback.current === job) { release(); setPhase('error'); }
        }
      }
      function stop() { release(); setPhase('idle'); }
      if (!provider) return null;
      if (phase === 'confirm') return h('div', { className:'rr-ex-item' },
        h('p', null, '只将上方简答交给 ' + provider.name + '（' + (provider.location === 'cloud' ? '云端，可能收费' : '本地') +
          '），使用声音「' + provider.voice + '」。停止后已产生的用量可能仍会计费。'),
        h('div', { className:'rr-ex-row' },
          h('button', { type:'button', onClick:play }, '确认朗读'),
          h('button', { type:'button', onClick:stop }, '取消朗读')));
      const busy = phase === 'playing' || phase === 'loading' || phase === 'checking';
      return h('div', { className:'rr-ex-row' },
        h('button', { type:'button', onClick:busy ? stop : () => readVoice(true) }, busy ? '停止朗读' : '朗读简答'),
        h('small', { role:'status' }, phase === 'checking' ? '正在核对语音设置…' : phase === 'loading' ? '正在合成…'
          : phase === 'error' ? '朗读暂不可用，请核对 DSH 语音设置。' : ''));
    }
