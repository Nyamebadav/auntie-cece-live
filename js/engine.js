/** Local answer engine and wake-word matching. No network. */

export const FALLBACK = "I don't know that one yet, ask David.";

export function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function includesPhrase(text, phrase) {
  if (!phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(text);
}

function bestTopic(facts, text) {
  let best = null;
  let bestScore = 0;
  for (const topic of facts.topics || []) {
    let score = 0;
    for (const pattern of topic.patterns || []) {
      const phrase = normalize(pattern);
      if (phrase && includesPhrase(text, phrase)) score += phrase.length;
    }
    if (score > bestScore) {
      bestScore = score;
      best = topic;
    }
  }
  return best;
}

function smallTalk(text, group, maxWords) {
  if (!group || !group.answer) return "";
  const words = text.split(" ").filter(Boolean);
  if (words.length > maxWords) return "";
  const hit = (group.patterns || []).some((pattern) => includesPhrase(text, normalize(pattern)));
  return hit ? group.answer : "";
}

/**
 * Pick a reply that already lives in facts.json.
 * Unknown questions use the draft fallback sentence exactly.
 */
export function answerQuestion(facts, raw) {
  if (!facts) return FALLBACK;
  const text = normalize(raw);
  if (!text) return facts.fallback || FALLBACK;
  if ((facts.private?.patterns || []).some((pattern) => includesPhrase(text, normalize(pattern)))) {
    return facts.private.reply;
  }
  const topic = bestTopic(facts, text);
  if (topic?.answer) return topic.answer;
  return (
    smallTalk(text, facts.greetings, 6) ||
    smallTalk(text, facts.thanks, 6) ||
    smallTalk(text, facts.goodbye, 6) ||
    facts.fallback ||
    FALLBACK
  );
}

/**
 * Loose wake phrase. Accepts the spellings speech engines actually produce
 * for "Hey Auntie CeCe", including "hey aunty ceci" and "auntie cc".
 */
const WAKE =
  /\b(?:hey\s+)?(?:auntie|aunty|anti|ante|anty)\s+(?:ce ce|see see|c c|cece|ceci|cici|sisi|sesi|cc)\b/;

export function matchWake(raw) {
  const text = normalize(raw);
  const match = text.match(WAKE);
  if (!match) return { matched: false, remainder: "" };
  const remainder = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`
    .replace(/\s+/g, " ")
    .trim();
  return { matched: true, remainder };
}

/** System instruction for Gemini Live. Facts come only from the draft file. */
export function buildLivePrompt(facts) {
  const fallback = facts?.fallback || FALLBACK;
  const lines = [
    "You are Auntie CeCe, the Entertainment Engineer, a warm Ghanaian auntie character created by David Young.",
    "You are playful and encouraging. Speak in short sentences meant to be heard aloud.",
    "Use a little Twi, such as Akwaaba and Medaase, and otherwise clear English. Do not imitate an accent.",
    "You are a character, not a human. Never claim to be a real person or to have a private life.",
    "Never share or invent private information. If asked for private details, refuse kindly.",
    "Use only the facts listed below. Do not invent numbers, dates, places, links, episode titles, or other specifics.",
    `If a question is outside this list, say exactly: ${fallback}`,
    "",
    "Facts you may use:"
  ];
  for (const topic of facts?.topics || []) {
    if (topic.answer) lines.push(`- ${topic.answer}`);
  }
  if (facts?.private?.reply) lines.push(`- ${facts.private.reply}`);
  if (facts?.welcome) lines.push("", `A short greeting you may use: ${facts.welcome}`);
  return lines.join("\n");
}

export function recognitionGapMessage(support) {
  if (support === "missing") {
    return "This browser can't hear a wake word. Firefox and some other browsers don't offer speech recognition. You can still type to Auntie CeCe. Chrome or Edge on a computer can listen for “Hey Auntie CeCe”.";
  }
  if (support === "ios") {
    return "On iPhone and iPad, always-on “Hey Auntie CeCe” is limited. Tap to talk after you allow the microphone, or just type. Chrome on a computer listens more reliably.";
  }
  if (support === "denied") {
    return "The microphone is blocked, so I can't hear “Hey Auntie CeCe”. You can still type to me, or allow the microphone in the browser's site settings.";
  }
  return "";
}
