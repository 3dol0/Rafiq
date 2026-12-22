export class GeminiCall {
  constructor({ audio, phase, transcript, learnerTranscript, userTurn, note, issue, lost }) {
    Object.assign(this, { audio, phase, transcript, learnerTranscript, userTurn, note, issue, lost });
    this.controller = new AbortController();
    this.channels = new Set();
    this.transcripts = new Map();
    this.pendingTurns = [];
    this.busy = true;
  }

  async connect(apiKey) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('افتح الموقع من الرابط المحلي عشان المتصفح يسمح باستخدام المايك.');
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      throw new Error(
        error.name === 'NotAllowedError'
          ? 'اسمح للمتصفح باستخدام المايك وابدأ المكالمة تاني.'
          : 'مش قادر أوصل للمايك. اتأكد إنه متوصل وجرّب تاني.',
      );
    }
    if (this.controller.signal.aborted) {
      this.stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.peer = new RTCPeerConnection();
    this.peer.ontrack = (event) => {
      if (this.controller.signal.aborted || event.track.kind !== 'audio') return;
      this.remoteStream = new MediaStream([event.track]);
      this.audio.srcObject = this.remoteStream;
      this.audio.play().catch(() => this.issue('المتصفح موقف الصوت. دوس على «تشغيل الصوت».', true));
    };
    this.peer.onconnectionstatechange = () => {
      if (this.peer.connectionState === 'failed' && !this.controller.signal.aborted) this.lost();
    };
    for (const track of this.stream.getAudioTracks()) this.peer.addTrack(track, this.stream);
    this.peer.addTransceiver?.('video', { direction: 'recvonly' });
    this.peer.ondatachannel = ({ channel }) => {
      if (channel.label === 'events') this.attachChannel(channel);
    };
    const offeredChannel = this.peer.createDataChannel('events');
    this.attachChannel(offeredChannel);
    try {
      await this.peer.setLocalDescription(await this.peer.createOffer());
      const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(30000)]);
      const response = await fetch('/api/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offer: this.peer.localDescription.sdp, apiKey }),
        cache: 'no-store',
        signal,
      });
      const sdp = await response.text();
      if (!response.ok) throw new Error(sdp);
      await this.peer.setRemoteDescription({ type: 'answer', sdp });
      if (!this.openChannel) {
        await new Promise((resolve, reject) => {
          const timeout = AbortSignal.any([this.controller.signal, AbortSignal.timeout(12000)]);
          timeout.throwIfAborted();
          offeredChannel.addEventListener('open', resolve, { once: true, signal: timeout });
          timeout.addEventListener(
            'abort',
            () => reject(new Error('الاتصال الصوتي ما اكتملش. جرّب تاني.')),
            { once: true },
          );
        });
      }
    } catch (error) {
      this.close();
      throw error;
    }
  }

  get openChannel() {
    return Array.from(this.channels).find((channel) => channel.readyState === 'open');
  }

  attachChannel(channel) {
    this.channels.add(channel);
    channel.binaryType = 'arraybuffer';
    channel.onmessage = ({ data }) => {
      try {
        const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
        const message = JSON.parse(text);
        for (const event of message.events || [message]) this.receive(event);
      } catch {
        if (!this.controller.signal.aborted) this.issue('اتعذّر قراءة رد من Gemini. جرّب تاني.');
      }
    };
    channel.onclose = () => {
      this.channels.delete(channel);
      if (!this.channels.size && !this.controller.signal.aborted) this.lost();
    };
  }

  releaseTransport() {
    clearTimeout(this.closeTimer);
    for (const channel of this.channels) channel.close();
    this.channels.clear();
    this.peer?.close();
  }

  close() {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.audio.srcObject === this.remoteStream) this.audio.srcObject = null;
    if (this.openChannel) {
      try {
        this.send({ event_type: 'interaction.cancel' });
        this.closeTimer = setTimeout(() => this.releaseTransport(), 800);
        return;
      } catch {
        // Close the local transport even if Gemini already disconnected.
      }
    }
    this.releaseTransport();
  }

  mute(muted) {
    this.stream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }

  send(event) {
    const channel = this.openChannel;
    if (!channel) throw new Error('المكالمة اتقطعت. ابدأ مكالمة تانية.');
    channel.send(JSON.stringify(event));
  }

  input(content) {
    this.send({ event_type: 'input', content });
    this.busy = true;
    this.phase('thinking');
  }

  text(text) {
    this.input([{ type: 'text', text }]);
  }

  explainSlide(page, total, extractedText, canvas) {
    const text =
      'App update: current lecture slide ' +
      page +
      ' of ' +
      total +
      '. Introduce this slide, explain it in Egyptian Arabic with its English terminology, then ask before moving on.' +
      '\nExtracted slide text (lecture material):\n' +
      extractedText.slice(0, 6000);
    const content = [{ type: 'text', text }];
    const messageLimit = Math.min(this.peer.sctp?.maxMessageSize || 65536, 235000);
    const imageBudget = messageLimit - new TextEncoder().encode(JSON.stringify(content)).length - 350;
    const snapshot = document.createElement('canvas');
    const longestSide = Math.max(canvas.width, canvas.height);
    for (
      let size = Math.min(longestSide, 1280);
      size >= 240 && imageBudget > 0;
      size = Math.floor(size * 0.74)
    ) {
      snapshot.width = Math.max(1, Math.round((size * canvas.width) / longestSide));
      snapshot.height = Math.max(1, Math.round((size * canvas.height) / longestSide));
      snapshot
        .getContext('2d', { alpha: false })
        .drawImage(canvas, 0, 0, snapshot.width, snapshot.height);
      const data = snapshot.toDataURL('image/jpeg', 0.76).split(',')[1];
      if (data && data.length <= imageBudget) {
        content.push({ type: 'image', mime_type: 'image/jpeg', data });
        break;
      }
    }
    this.input(content);
  }

  async processTurns() {
    if (this.busy || this.processing || this.controller.signal.aborted) return;
    this.processing = true;
    try {
      while (!this.busy && this.pendingTurns.length && !this.controller.signal.aborted) {
        await this.userTurn(this.pendingTurns.shift());
      }
    } catch (error) {
      if (!this.controller.signal.aborted) this.issue(error.message);
    } finally {
      this.processing = false;
      if (!this.busy && !this.controller.signal.aborted) this.phase('waiting');
    }
  }

  receive(event) {
    if (this.controller.signal.aborted) {
      if (['interaction.cancelled', 'interaction.completed'].includes(event.event_type))
        this.releaseTransport();
      return;
    }
    switch (event.event_type) {
      case 'interaction.status_update':
        if (event.status === 'idle') {
          this.busy = false;
          void this.processTurns();
        } else if (event.status === 'in_progress' || event.status === 'requires_action') {
          this.busy = true;
          this.phase('thinking');
        } else if (
          event.status === 'failed' ||
          event.status === 'cancelled' ||
          event.status === 'completed'
        ) {
          this.lost();
        }
        break;
      case 'output.audio.start':
        this.busy = true;
        this.phase('speaking');
        break;
      case 'output.interrupted':
        this.phase('listening');
        break;
      case 'output.transcript.start':
        this.transcripts.set(event.transcript_id, { source: event.source, text: '' });
        if (event.source === 'user') {
          this.busy = true;
          this.phase('listening');
        }
        break;
      case 'output.transcript.delta': {
        const entry = this.transcripts.get(event.transcript_id);
        if (!entry || event.transcription_type === 'interim' || !event.text) break;
        entry.text += event.text;
        if (entry.source !== 'user') this.transcript(entry.text);
        break;
      }
      case 'output.transcript.stop': {
        const entry = this.transcripts.get(event.transcript_id);
        this.transcripts.delete(event.transcript_id);
        if (!entry) break;
        const text = event.text?.trim() || entry.text.trim();
        if (entry.source === 'user' && text) {
          this.learnerTranscript(text);
          this.pendingTurns.push(text);
          void this.processTurns();
        } else if (entry.source !== 'user') {
          this.transcript(text, true);
        }
        break;
      }
      case 'function_call': {
        if (!event.call_id) break;
        const saved =
          event.name === 'add_note' && this.note(event.arguments?.text, event.arguments?.slide);
        this.send({
          event_type: 'function_result',
          call_id: event.call_id,
          name: event.name,
          is_error: !saved,
          result: { saved },
        });
        break;
      }
      case 'interaction.cancelled':
      case 'interaction.completed':
        this.lost();
        break;
      case 'error': {
        this.busy = false;
        const quota = ['RESOURCE_EXHAUSTED', 'quota_exceeded', 'rate_limit_exceeded', 429].includes(
          event.error?.code,
        );
        this.issue(quota ? 'وصلت لحد استخدام Gemini للمشروع.' : 'حصلت مشكلة في رد Gemini. جرّب تاني.');
        void this.processTurns();
        break;
      }
    }
  }
}
