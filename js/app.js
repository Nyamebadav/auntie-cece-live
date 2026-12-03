import { startNebula } from "./nebula.js";
import {
  answerQuestion,
  buildLivePrompt,
  matchWake,
  recognitionGapMessage
} from "./engine.js";
import { sanitizeWorkerUrl, sessionEndpoint } from "./safe-url.js";
import { createSpeaker } from "./speech.js";
import { startLiveSession } from "./live.js";

const URL_KEY = "auntieCeceWorkerUrl";
const VOICE_KEY = "auntieCeceVoice";
const SILENCE_MS = 30000;
const SESSION_MS = 10 * 60 * 1000;
const ROOT = new URL("../", import.meta.url);

const $ = (id) => document.getElementById(id);

const portrait = $("portrait-wrap");
const wave = $("wave");
const waveLabel = $("wave-label");
const tapBtn = $("tap-talk");
const micBtn = $("mic");
const chat = $("chat");
const listenPill = $("listen-pill");
const modePill = $("mode-pill");
const speechNote = $("speech-note");
const armHint = $("arm-hint");
const hearing = $("hearing");
const askInput = $("ask");
const voiceInput = $("voice");
const callTimer = $("call-timer");
const callCaption = $("call-caption");
const toast = $("toast");
const settingsDialog = $("settings");
const workerInput = $("worker-url");
const settingsError = $("settings-error");
const settingsSource = $("settings-source");

let facts = null;
let factsReady = Promise.resolve();
let phase = "idle";
let liveMode = false;
let live = null;
let ending = false;
let speakingNow = false;
let listenWanted = false;
let micArmed = false;
let sessionStarted = 0;
let silenceTimer = 0;
let capTimer = 0;
let clockTimer = 0;
let restartTimer = 0;
let toastTimer = 0;
let rec = null;
let lastFinal = "";
let lastFinalAt = 0;
let userBubble = null;
let auntieBubble = null;
let callMicMuted = false;

const speaker = createSpeaker({
  onStart: () => setSpeaking(true),
  onEnd: () => setSpeaking(false)
});

function fromRoot(path) {
  return new URL(path, ROOT).href;
}

function readStore(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function storedWorkerRaw() {
  const saved = readStore(URL_KEY);
  if (saved !== null) return saved;
  return window.AUNTIE_CECE_CONFIG?.LIVE_WORKER_URL || "";
}

function workerEndpoint() {
  try {
    return sessionEndpoint(storedWorkerRaw());
  } catch {
    return "";
  }
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 5200);
}

function addBubble(role, text) {
  const item = document.createElement("div");
  item.className = `bubble ${role}`;
  const who = document.createElement("span");
  who.className = "sr-only";
  who.textContent = role === "user" ? "You said" : "Auntie CeCe said";
  const body = document.createElement("p");
  body.textContent = text;
  item.append(who, body);
  chat.appendChild(item);
  chat.scrollTop = chat.scrollHeight;
  return item;
}

function setCaption(prefix, text) {
  callCaption.textContent = text ? `${prefix}: ${text}` : "";
}

function renderChrome() {
  const inSession = phase === "session" || phase === "goodbye";
  portrait.classList.toggle("is-speaking", speakingNow);
  $("call-frame").classList.toggle("is-speaking", speakingNow);
  wave.classList.toggle("is-speaking", speakingNow);
  document.body.dataset.phase = phase;
  document.body.dataset.speaking = speakingNow ? "1" : "0";
  document.body.classList.toggle("in-session", inSession);

  const listenText = speakingNow
    ? "Speaking…"
    : inSession
      ? "Listening…"
      : "Listening for “Hey Auntie CeCe”";
  const listenLabel = listenPill.querySelector("span");
  if (listenLabel) listenLabel.textContent = listenText;
  else listenPill.textContent = listenText;
  waveLabel.textContent = speakingNow ? "Speaking..." : inSession ? "Listening..." : "Ready";

  const talkLabel = inSession ? "End talk" : "Tap to talk";
  tapBtn.textContent = talkLabel;
  micBtn.setAttribute("aria-label", talkLabel);
  micBtn.classList.toggle("is-live", inSession && !speakingNow);
  tapBtn.classList.toggle("is-end", inSession);

  if (liveMode && phase === "session") modePill.textContent = "Live";
  else if (workerEndpoint()) modePill.textContent = "Live ready";
  else modePill.textContent = "Free mode";
  modePill.classList.toggle("is-live", liveMode && phase === "session");
  modePill.classList.toggle("is-ready", !liveMode && Boolean(workerEndpoint()));
  armHint.hidden = supportKind() === "missing" || phase !== "idle" || micArmed;
}

function setSpeaking(on) {
  speakingNow = on;
  if (on) pauseRecognition();
  else if (listenWanted) scheduleRestart();
  renderChrome();
}

function noteActivity() {
  if (phase !== "session") return;
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => {
    endSession("silence");
  }, SILENCE_MS);
}

function clearSessionTimers() {
  clearTimeout(silenceTimer);
  clearTimeout(capTimer);
  clearInterval(clockTimer);
}

function tickClock() {
  const elapsed = Math.max(0, Date.now() - sessionStarted);
  const total = Math.floor(elapsed / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  callTimer.textContent = `${mm}:${ss}`;
}

function showCall(on) {
  document.body.classList.toggle("in-call", on);
  $("call-view").hidden = !on;
  $("free-stage").hidden = on;
  if (on) {
    tickClock();
    clockTimer = setInterval(tickClock, 250);
  }
}

function unlockAudio() {
  $("simli-audio").play?.().catch(() => {});
  $("simli-video").play?.().catch(() => {});
}

function ensureRecognition() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) return null;
  if (rec) return rec;
  rec = new Ctor();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = "en-US";
  rec.onstart = () => {
    micArmed = true;
    armHint.hidden = true;
  };
  rec.onresult = (event) => {
    let interim = "";
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) finalText += text;
      else interim += text;
    }
    if (interim.trim()) {
      hearing.hidden = false;
      hearing.textContent = interim.trim();
    }
    if (finalText.trim()) {
      hearing.hidden = true;
      const clean = finalText.trim();
      const now = Date.now();
      if (clean === lastFinal && now - lastFinalAt < 1600) return;
      lastFinal = clean;
      lastFinalAt = now;
      handleUserText(clean, "voice");
    }
  };
  rec.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      listenWanted = false;
      speechNote.hidden = false;
      speechNote.textContent = recognitionGapMessage("denied");
    }
  };
  rec.onend = () => {
    if (listenWanted && !speakingNow) scheduleRestart();
  };
  return rec;
}

function scheduleRestart() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (!listenWanted || speakingNow || liveMode) return;
    try {
      rec?.start();
    } catch {
      /* already started */
    }
  }, 280);
}

function armRecognition() {
  const next = ensureRecognition();
  if (!next) return false;
  listenWanted = true;
  try {
    next.start();
  } catch {
    /* Chrome throws if a session is already running. */
  }
  return true;
}

function pauseRecognition() {
  clearTimeout(restartTimer);
  try {
    rec?.stop();
  } catch {
    /* not running */
  }
}

function stopRecognition() {
  listenWanted = false;
  pauseRecognition();
}

function supportKind() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ua = navigator.userAgent || "";
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!Ctor) return "missing";
  if (iOS) return "ios";
  return "ok";
}

async function closeLive() {
  const handle = live;
  live = null;
  liveMode = false;
  if (handle) {
    try {
      handle.close();
    } catch {
      /* ignore */
    }
  }
  showCall(false);
  callMicMuted = false;
  $("call-mic").classList.remove("is-muted");
  $("call-mic").setAttribute("aria-pressed", "false");
}

async function endSession(reason) {
  if (phase === "idle" || ending) return;
  ending = true;
  clearSessionTimers();
  stopRecognition();
  await closeLive();
  hearing.hidden = true;
  userBubble = null;
  auntieBubble = null;

  if (reason === "silence") {
    phase = "idle";
    ending = false;
    renderChrome();
    showToast(facts?.silenceLine || "Say Hey Auntie CeCe when you want me.");
    if (micArmed) armRecognition();
    return;
  }

  phase = "goodbye";
  renderChrome();
  const line = facts?.sessionGoodbye || "Medaase, my dear. Say Hey Auntie CeCe when you want me again.";
  addBubble("auntie", line);
  setCaption("Auntie CeCe", line);
  await speaker.speak(line);
  phase = "idle";
  ending = false;
  renderChrome();
  if (micArmed) armRecognition();
}

async function failLive(message) {
  if (!liveMode && !live) return;
  await closeLive();
  showToast(message || "Live voice isn't available, so I'm answering from what I already know.");
  if (phase === "session") {
    armRecognition();
    noteActivity();
  }
  renderChrome();
}

async function startSession({ greet, listen }) {
  if (phase !== "idle" || ending) return;
  phase = "session";
  sessionStarted = Date.now();
  clearSessionTimers();
  capTimer = setTimeout(() => endSession("cap"), SESSION_MS);
  noteActivity();
  renderChrome();

  const endpoint = workerEndpoint();
  if (!endpoint && listen) armRecognition();

  if (endpoint) {
    stopRecognition();
    unlockAudio();
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        video: false
      });
      live = await startLiveSession({
        endpoint,
        stream,
        systemPrompt: buildLivePrompt(facts),
        video: $("simli-video"),
        audio: $("simli-audio"),
        greet,
        onUserText: (text, final) => updateUser(text, final),
        onAuntieText: (text, final) => updateAuntie(text, final),
        onSpeaking: (on) => setSpeaking(on),
        onActivity: () => noteActivity(),
        onLevel: (level) => {
          $("you-level").style.transform = `scaleX(${Math.min(1, Math.max(0.08, level * 9))})`;
        },
        onFail: (message) => failLive(message)
      });
      liveMode = true;
      showCall(true);
      renderChrome();
      return;
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      await closeLive();
      showToast(error?.message || "Live voice isn't available, so I'm answering from what I already know.");
      if (listen) armRecognition();
    }
  }

  if (greet) {
    const line = facts?.wakeGreeting || facts?.welcome;
    if (line) {
      addBubble("auntie", line);
      setCaption("Auntie CeCe", line);
      await speaker.speak(line);
      if (phase === "session") noteActivity();
    }
  }
  renderChrome();
}

function updateUser(text, final) {
  if (!text) return;
  noteActivity();
  if (!userBubble) userBubble = addBubble("user", text);
  else userBubble.querySelector("p").textContent = text;
  setCaption("You", text);
  if (final) userBubble = null;
}

function updateAuntie(text, final) {
  if (!text) return;
  noteActivity();
  if (!auntieBubble) auntieBubble = addBubble("auntie", text);
  else auntieBubble.querySelector("p").textContent = text;
  setCaption("Auntie CeCe", text);
  chat.scrollTop = chat.scrollHeight;
  if (final) auntieBubble = null;
}

async function ask(question) {
  addBubble("user", question);
  setCaption("You", question);
  noteActivity();
  if (live && liveMode) {
    live.sendText(question);
    return;
  }
  const reply = answerQuestion(facts, question);
  addBubble("auntie", reply);
  setCaption("Auntie CeCe", reply);
  await speaker.speak(reply);
  if (phase === "session") noteActivity();
}

async function handleUserText(raw, source = "text") {
  const text = String(raw || "").trim();
  if (!text || ending || phase === "goodbye") return;
  await factsReady;
  const wake = matchWake(text);
  if (phase !== "session") {
    if (!wake.matched) {
      if (source === "voice") return;
      await startSession({ greet: false, listen: false });
      if (phase !== "session") return;
      await ask(text);
      return;
    }
    if (wake.remainder) {
      await startSession({ greet: false, listen: false });
      if (phase !== "session") return;
      await ask(wake.remainder);
      return;
    }
    await startSession({ greet: true, listen: true });
    return;
  }
  const question = wake.matched ? wake.remainder : text;
  if (!question) return;
  await ask(question);
}

function onTalkClick() {
  if (ending) return;
  if (phase === "session" || phase === "goodbye") {
    endSession("end");
    return;
  }
  startSession({ greet: true, listen: true });
}

function describeSettings() {
  const saved = readStore(URL_KEY);
  if (saved !== null && saved.trim()) settingsSource.textContent = "Using the address saved in this browser.";
  else if (saved !== null) settingsSource.textContent = "Live mode is off in this browser, even if config.js has an address.";
  else if ((window.AUNTIE_CECE_CONFIG?.LIVE_WORKER_URL || "").trim()) settingsSource.textContent = "Using the address in config.js.";
  else settingsSource.textContent = "No worker address yet. Free mode answers on this device.";
  try {
    sessionEndpoint(workerInput.value);
    settingsError.textContent = "";
  } catch (error) {
    settingsError.textContent = error.message;
  }
}

function openSettings() {
  workerInput.value = storedWorkerRaw();
  describeSettings();
  settingsDialog.showModal();
}

function saveSettings() {
  try {
    const clean = sanitizeWorkerUrl(workerInput.value);
    writeStore(URL_KEY, clean);
    workerInput.value = clean;
    settingsError.textContent = "";
    describeSettings();
    renderChrome();
    showToast(clean ? "Live mode is ready on this browser." : "Live mode is off on this browser.");
  } catch (error) {
    settingsError.textContent = error.message;
  }
}

async function sharePage() {
  const payload = {
    title: "Talk with Auntie CeCe",
    text: "Come talk with Auntie CeCe.",
    url: location.href
  };
  try {
    if (navigator.share) {
      await navigator.share(payload);
      return;
    }
  } catch (error) {
    if (error?.name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(location.href);
    showToast("Link copied.");
  } catch {
    showToast(location.href);
  }
}

function bind() {
  $("composer").addEventListener("submit", (event) => {
    event.preventDefault();
    const text = askInput.value.trim();
    if (!text) return;
    askInput.value = "";
    handleUserText(text);
  });
  $("call-ask").addEventListener("submit", (event) => {
    event.preventDefault();
    const box = $("call-ask-input");
    const text = box.value.trim();
    if (!text) return;
    box.value = "";
    handleUserText(text);
  });
  tapBtn.addEventListener("click", onTalkClick);
  micBtn.addEventListener("click", onTalkClick);
  $("share").addEventListener("click", sharePage);
  $("settings-btn").addEventListener("click", openSettings);
  $("close-settings").addEventListener("click", () => settingsDialog.close());
  settingsDialog.addEventListener("click", (event) => {
    if (event.target === settingsDialog) settingsDialog.close();
  });
  $("save-url").addEventListener("click", saveSettings);
  $("free-url").addEventListener("click", () => {
    writeStore(URL_KEY, "");
    workerInput.value = "";
    settingsError.textContent = "";
    describeSettings();
    renderChrome();
    showToast("Live mode is off on this browser.");
  });
  $("reset-url").addEventListener("click", () => {
    try {
      localStorage.removeItem(URL_KEY);
    } catch {
      /* ignore */
    }
    workerInput.value = window.AUNTIE_CECE_CONFIG?.LIVE_WORKER_URL || "";
    describeSettings();
    renderChrome();
    showToast("Using the address from config.js.");
  });
  voiceInput.addEventListener("change", () => {
    speaker.setEnabled(voiceInput.checked);
    writeStore(VOICE_KEY, voiceInput.checked ? "1" : "0");
  });
  $("call-mic").addEventListener("click", () => {
    callMicMuted = !callMicMuted;
    live?.mute(callMicMuted);
    $("call-mic").classList.toggle("is-muted", callMicMuted);
    $("call-mic").setAttribute("aria-pressed", callMicMuted ? "true" : "false");
  });
  $("call-cc").addEventListener("click", () => {
    const hidden = callCaption.hidden;
    callCaption.hidden = !hidden;
    $("call-cc").setAttribute("aria-pressed", hidden ? "false" : "true");
  });
  $("call-end").addEventListener("click", () => endSession("end"));
}

async function init() {
  const portraitSrc = fromRoot("assets/auntie-cece.png");
  for (const image of document.querySelectorAll("[data-portrait]")) image.src = portraitSrc;
  $("simli-video").poster = portraitSrc;
  startNebula($("nebula"));
  bind();

  const voiceSaved = readStore(VOICE_KEY);
  if (voiceSaved === "0") voiceInput.checked = false;
  speaker.setEnabled(voiceInput.checked);

  const kind = supportKind();
  const gap = recognitionGapMessage(kind);
  if (gap) {
    speechNote.hidden = false;
    speechNote.textContent = gap;
    if (kind === "missing") armHint.hidden = true;
  }

  renderChrome();
  factsReady = (async () => {
    try {
      const response = await fetch(fromRoot("persona/facts.json"));
      if (!response.ok) throw new Error("missing");
      facts = await response.json();
      addBubble("auntie", facts.welcome);
    } catch {
      addBubble("auntie", "I can't reach my notes right now, my dear. Ask David.");
      showToast("Auntie CeCe's notes didn't load. You can still try again in a moment.");
    }
    renderChrome();
  })();
  await factsReady;
}

init();
