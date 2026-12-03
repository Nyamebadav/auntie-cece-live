/** On-device voice. Picks a warm English female voice when the browser has one. */

const FEMALE =
  /female|woman|samantha|victoria|karen|moira|fiona|tessa|serena|libby|sonia|aria|jenny|zira|susan|kathy|hazel|veena/;
const MALE = /\bmale\b|daniel|alex\b|\bfred\b|david|george|rishi|\btom\b|arthur/;

export function pickWarmVoice(voices) {
  let best = null;
  let bestScore = 0;
  for (const voice of voices || []) {
    const name = `${voice.name} ${voice.lang}`.toLowerCase();
    let score = 0;
    const female = FEMALE.test(name);
    if (female) score += 6;
    if (MALE.test(name) && !female) score -= 4;
    if ((voice.lang || "").toLowerCase().startsWith("en")) score += 2;
    if (/en-gb|en-uk/.test(name) || (voice.lang || "").toLowerCase() === "en-gb") score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return bestScore > 0 ? best : null;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createSpeaker({ onStart, onEnd }) {
  let enabled = true;
  let generation = 0;

  function voices() {
    try {
      return window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    } catch {
      return [];
    }
  }

  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.addEventListener?.("voiceschanged", () => voices());
  }

  function utter(text, mine) {
    return new Promise((resolve) => {
      const finish = () => resolve();
      const safety = setTimeout(finish, 20000);
      let kick = 0;
      const done = () => {
        clearTimeout(safety);
        clearInterval(kick);
        finish();
      };
      if (!enabled || !window.speechSynthesis || mine !== generation) {
        done();
        return;
      }
      const synth = window.speechSynthesis;
      try {
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        const voice = pickWarmVoice(synth.getVoices());
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } else {
          utterance.lang = "en-GB";
        }
        utterance.rate = 0.96;
        utterance.pitch = 1;
        utterance.onend = done;
        utterance.onerror = done;
        synth.speak(utterance);
        kick = setInterval(() => {
          if (mine !== generation) {
            done();
            return;
          }
          if (synth.paused) synth.resume();
        }, 4000);
      } catch {
        done();
      }
    });
  }

  return {
    setEnabled(value) {
      enabled = Boolean(value);
      if (!enabled && window.speechSynthesis) {
        generation += 1;
        try {
          window.speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
      }
    },
    async speak(text) {
      const clean = String(text || "").trim();
      if (!clean) return;
      const mine = ++generation;
      const words = clean.split(/\s+/).length;
      const minHold = Math.min(8000, Math.max(2400, words * 280));
      if (mine === generation) onStart?.();
      try {
        await Promise.all([wait(minHold), utter(clean, mine)]);
      } finally {
        if (mine === generation) onEnd?.();
      }
    },
    stop() {
      generation += 1;
      if (window.speechSynthesis) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
      }
      onEnd?.();
    }
  };
}
