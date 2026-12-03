/**
 * Simli lip-sync over the public streaming protocol.
 * The API key never comes here — only a short-lived session token.
 * Audio in is PCM16, 16 kHz, mono.
 */

const SIMLI_WS = "wss://api.simli.ai/compose/webrtc/p2p";
const CHUNK_BYTES = 6000;

function openSocket(sessionToken) {
  const url = new URL(SIMLI_WS);
  url.searchParams.set("session_token", sessionToken);
  url.searchParams.set("enableSFU", "true");
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const opened = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Simli took too long to connect.")), 15000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("Simli didn't connect."));
    }, { once: true });
  });
  return { ws, opened };
}

function iceGathered(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") {
      resolve();
      return;
    }
    let quiet = setTimeout(resolve, 500);
    const cap = setTimeout(resolve, 2500);
    pc.addEventListener("icecandidate", (event) => {
      clearTimeout(quiet);
      if (event.candidate) quiet = setTimeout(resolve, 400);
      else {
        clearTimeout(cap);
        resolve();
      }
    });
  });
}

function normalizeIce(iceServers) {
  if (Array.isArray(iceServers) && iceServers.length) return iceServers;
  return [{ urls: ["stun:stun.l.google.com:19302"] }];
}

export async function startSimli({ sessionToken, iceServers, video, audio, onSpeaking, onStart, onStop }) {
  const { ws, opened } = openSocket(sessionToken);
  const pc = new RTCPeerConnection({ iceServers: normalizeIce(iceServers) });
  pc.addTransceiver("audio", { direction: "recvonly" });
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.addEventListener("track", (event) => {
    const element = event.track.kind === "video" ? video : audio;
    element.srcObject = event.streams[0];
    element.play?.().catch(() => {});
  });

  let closed = false;
  let started = false;
  let intentional = false;
  let closingReason = "";
  let failReady = () => {};
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Simli didn't start the face in time.")), 20000);
    failReady = (error) => {
      clearTimeout(timer);
      reject(error);
    };
    const succeed = () => {
      clearTimeout(timer);
      started = true;
      onStart?.();
      resolve();
    };
    ws.addEventListener("message", async (event) => {
      const data = typeof event.data === "string" ? event.data : "";
      if (!data) return;
      if (data.startsWith("{")) {
        let message;
        try {
          message = JSON.parse(data);
        } catch {
          return;
        }
        if (message.type === "answer" && message.sdp) {
          try {
            await pc.setRemoteDescription(message);
          } catch (error) {
            failReady(error);
          }
        }
        return;
      }
      if (data === "START") {
        succeed();
        return;
      }
      if (data === "SPEAK" || data === "SILENT") {
        onSpeaking?.(data === "SPEAK");
        return;
      }
      if (data.startsWith("CLOSING REASON:")) {
        closingReason = data.slice("CLOSING REASON:".length).trim();
        return;
      }
      if (data === "STOP") {
        if (!started) failReady(new Error(closingReason || "Simli stopped."));
        else if (!intentional) onStop?.(closingReason);
        return;
      }
      if (/^(ERROR|RATE LIMIT|STOP REASON|CLIENT NOT CONNECTED)/.test(data)) {
        const error = new Error(data.slice(0, 180));
        if (!started) failReady(error);
        else if (!intentional) onStop?.(data.slice(0, 180));
      }
    });
    ws.addEventListener("close", () => {
      if (!started) failReady(new Error(closingReason || "Simli closed the session."));
      else if (!intentional) onStop?.(closingReason);
    });
  });

  const stop = () => {
    if (closed) return;
    closed = true;
    intentional = true;
    failReady(new Error("Simli closed."));
    try { ws.close(); } catch { /* ignore */ }
    try { pc.close(); } catch { /* ignore */ }
  };

  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState === "failed") stop();
  });

  try {
    const offerPromise = (async () => {
      await pc.setLocalDescription(await pc.createOffer());
      await iceGathered(pc);
    })();
    await opened;
    await offerPromise;
    ws.send(JSON.stringify({ type: pc.localDescription.type, sdp: pc.localDescription.sdp }));
    await ready;
  } catch (error) {
    stop();
    throw error instanceof Error ? error : new Error("Simli didn't start.");
  }

  return {
    sendPcm16(pcm) {
      if (closed || ws.readyState !== WebSocket.OPEN || !pcm?.length) return;
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      for (let i = 0; i < bytes.length; i += CHUNK_BYTES) {
        const end = Math.min(bytes.length, i + CHUNK_BYTES);
        const even = end - ((end - i) % 2);
        if (even > i) ws.send(bytes.slice(i, even));
      }
    },
    interrupt() {
      if (!closed && ws.readyState === WebSocket.OPEN) ws.send("SKIP");
    },
    close: stop
  };
}
