/**
 * Gemini Live (native audio, ephemeral token) with Simli lip-sync.
 * If either side fails to start, the caller falls back to free mode.
 */

import { startSimli } from "./simli.js";
import {
  b64ToPcm16,
  concatPcm16,
  downsampleFloatToPcm16,
  pcm16ToB64,
  rateFromMime,
  resamplePcm16,
  rms
} from "./audio-util.js";

const GEMINI_WS =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

function mergeTranscript(previous, next) {
  const piece = String(next || "").trim();
  if (!piece) return previous || "";
  if (!previous) return piece;
  if (piece.startsWith(previous)) return piece;
  if (previous.endsWith(piece)) return previous;
  const max = Math.min(previous.length, piece.length);
  for (let size = max; size > 8; size--) {
    if (previous.slice(-size) === piece.slice(0, size)) return previous + piece.slice(size);
  }
  return `${previous} ${piece}`.replace(/\s+/g, " ").trim();
}

async function readError(response) {
  try {
    const data = await response.json();
    if (data?.error) return String(data.error).slice(0, 180);
  } catch {
    /* ignore */
  }
  return `Live mode didn't start (${response.status}).`;
}

function pcmQueue(ctx) {
  let next = 0;
  const sources = [];
  return {
    play(int16, rate) {
      if (!int16?.length) return;
      const floats = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) floats[i] = int16[i] / 32768;
      const buffer = ctx.createBuffer(1, floats.length, rate);
      buffer.copyToChannel(floats, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const now = ctx.currentTime;
      if (next < now + 0.02) next = now + 0.06;
      source.start(next);
      next += buffer.duration;
      sources.push(source);
      source.onended = () => {
        const index = sources.indexOf(source);
        if (index >= 0) sources.splice(index, 1);
      };
    },
    stop() {
      for (const source of sources) {
        try { source.stop(); } catch { /* already stopped */ }
      }
      sources.length = 0;
      next = 0;
    }
  };
}

async function attachMic(ctx, stream, onFloat) {
  const source = ctx.createMediaStreamSource(stream);
  try {
    await ctx.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
    const node = new AudioWorkletNode(ctx, "pcm-capture");
    node.port.onmessage = (event) => onFloat(event.data);
    source.connect(node);
    return () => {
      source.disconnect();
      node.disconnect();
    };
  } catch {
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    processor.onaudioprocess = (event) => onFloat(event.inputBuffer.getChannelData(0).slice(0));
    source.connect(processor);
    processor.connect(mute);
    mute.connect(ctx.destination);
    return () => {
      source.disconnect();
      processor.disconnect();
      mute.disconnect();
    };
  }
}

export async function startLiveSession({
  endpoint,
  stream,
  systemPrompt,
  video,
  audio,
  greet,
  onUserText,
  onAuntieText,
  onSpeaking,
  onActivity,
  onLevel,
  onFail
}) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  });
  if (!response.ok) throw new Error(await readError(response));
  const data = await response.json();
  const token = data.geminiToken || data.token || data.name;
  if (!token || !data.simli?.sessionToken) {
    throw new Error(data.error || "Live mode didn't return both session tokens.");
  }

  const model = data.model || "gemini-4-live";
  const voice = data.voice || "Kore";
  let closed = false;
  let failed = false;
  let setupReady = false;
  let simli = null;
  let ws = null;
  let detachMic = () => {};
  let muted = false;
  const ctx = new AudioContext();
  const player = pcmQueue(ctx);
  const pending = [];
  let userAcc = "";
  let auntieAcc = "";
  let speakTimer = 0;

  const fail = (message) => {
    if (closed || failed) return;
    failed = true;
    onFail?.(message || "Live voice stopped. I'll answer from what I already know.");
  };

  const cleanup = () => {
    closed = true;
    clearTimeout(speakTimer);
    detachMic();
    try { simli?.close(); } catch { /* ignore */ }
    try { ws?.close(); } catch { /* ignore */ }
    player.stop();
    stream?.getTracks().forEach((track) => track.stop());
    ctx.close().catch(() => {});
  };

  const markSpeaking = (on) => {
    clearTimeout(speakTimer);
    if (on) onSpeaking?.(true);
    else speakTimer = setTimeout(() => onSpeaking?.(false), 400);
  };

  const sendJson = (message) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  };

  const flushMic = () => {
    if (!setupReady || !pending.length) return;
    const merged = concatPcm16(pending.splice(0, pending.length));
    sendJson({
      realtimeInput: {
        audio: {
          data: pcm16ToB64(merged),
          mimeType: "audio/pcm;rate=16000"
        }
      }
    });
  };

  try {
    await ctx.resume();
    ws = new WebSocket(`${GEMINI_WS}?access_token=${encodeURIComponent(token)}`);

    const geminiReady = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Gemini took too long to answer.")), 15000);
      ws.addEventListener("open", () => {
        sendJson({
          setup: {
            model: model.startsWith("models/") ? model : `models/${model}`,
            generationConfig: {
              responseModalities: ["AUDIO"],
              temperature: 0.8,
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
              }
            },
            systemInstruction: { parts: [{ text: systemPrompt }] },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            realtimeInputConfig: {
              automaticActivityDetection: {
                disabled: false,
                silenceDurationMs: 1600,
                prefixPaddingMs: 300
              },
              activityHandling: "START_OF_ACTIVITY_INTERRUPTS"
            }
          }
        });
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("Gemini didn't connect."));
      });
      ws.addEventListener("close", () => {
        if (!setupReady) {
          clearTimeout(timer);
          reject(new Error("Gemini closed before the session started."));
        } else if (!closed) {
          fail("Live voice dropped, so I'll answer from what I already know.");
        }
      });
      ws.addEventListener("message", async (event) => {
        let raw = event.data;
        if (raw instanceof Blob) raw = await raw.text();
        else if (raw instanceof ArrayBuffer) raw = new TextDecoder().decode(raw);
        let message;
        try {
          message = JSON.parse(raw);
        } catch {
          return;
        }
        if (message.setupComplete || message.setup_complete) {
          setupReady = true;
          clearTimeout(timer);
          resolve();
        }
        const server = message.serverContent || message.server_content;
        if (!server) return;
        const parts = server.modelTurn?.parts || server.model_turn?.parts || [];
        for (const part of parts) {
          const inline = part.inlineData || part.inline_data;
          if (!inline?.data) continue;
          const rate = rateFromMime(inline.mimeType || inline.mime_type);
          const pcm = b64ToPcm16(inline.data);
          onActivity?.();
          markSpeaking(true);
          if (simli) simli.sendPcm16(rate === 16000 ? pcm : resamplePcm16(pcm, rate, 16000));
          else player.play(pcm, rate);
        }
        const input = server.inputTranscription || server.input_transcription;
        if (input?.text) {
          userAcc = mergeTranscript(userAcc, input.text);
          onUserText?.(userAcc, Boolean(input.finished));
          onActivity?.();
          if (input.finished) userAcc = "";
        }
        const output = server.outputTranscription || server.output_transcription;
        if (output?.text) {
          auntieAcc = mergeTranscript(auntieAcc, output.text);
          onAuntieText?.(auntieAcc, false);
          onActivity?.();
        }
        if (server.interrupted) {
          simli?.interrupt();
          player.stop();
          markSpeaking(false);
          if (auntieAcc) onAuntieText?.(auntieAcc, true);
          auntieAcc = "";
          userAcc = "";
        }
        if (server.turnComplete || server.turn_complete) {
          markSpeaking(false);
          if (auntieAcc) onAuntieText?.(auntieAcc, true);
          if (userAcc) onUserText?.(userAcc, true);
          auntieAcc = "";
          userAcc = "";
        }
      });
    });

    const simliPromise = startSimli({
      sessionToken: data.simli.sessionToken,
      iceServers: data.simli.iceServers,
      video,
      audio,
      onSpeaking: (speaking) => markSpeaking(speaking),
      onStop: (reason) => fail(reason ? `The talking face stopped (${reason}). I'll answer from what I already know.` : "The talking face stopped. I'll answer from what I already know.")
    }).then((session) => {
      simli = session;
      return session;
    });

    await Promise.all([simliPromise, geminiReady]);

    detachMic = await attachMic(ctx, stream, (float32) => {
      if (closed) return;
      const level = rms(float32);
      onLevel?.(level);
      if (!muted && level > 0.05) onActivity?.();
      const pcm = downsampleFloatToPcm16(float32, ctx.sampleRate, 16000);
      if (!pcm.length) return;
      if (muted) pcm.fill(0);
      pending.push(pcm);
      const total = pending.reduce((sum, chunk) => sum + chunk.length, 0);
      if (total >= 1600) flushMic();
    });

    if (greet) {
      sendJson({
        clientContent: {
          turns: [{
            role: "user",
            parts: [{
              text: "The visitor just arrived and said hello. Greet them in character in one or two short spoken sentences. You may say Akwaaba. Do not invent facts."
            }]
          }],
          turnComplete: true
        }
      });
    }
  } catch (error) {
    cleanup();
    throw error instanceof Error ? error : new Error("Live mode didn't start.");
  }

  return {
    sendText(text) {
      sendJson({
        clientContent: {
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: true
        }
      });
    },
    mute(value) {
      muted = Boolean(value);
    },
    close() {
      cleanup();
    }
  };
}
