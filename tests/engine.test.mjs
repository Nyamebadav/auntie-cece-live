import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FALLBACK,
  answerQuestion,
  buildLivePrompt,
  matchWake,
  normalize,
  recognitionGapMessage
} from "../js/engine.js";
import { sanitizeWorkerUrl, sessionEndpoint } from "../js/safe-url.js";
import { pickWarmVoice } from "../js/speech.js";
import { downsampleFloatToPcm16, resamplePcm16 } from "../js/audio-util.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const facts = JSON.parse(await readFile(path.join(root, "persona/facts.json"), "utf8"));

function topic(id) {
  const found = facts.topics.find((item) => item.id === id);
  assert.ok(found, `missing topic ${id}`);
  return found;
}

assert.equal(facts.draft, true);
assert.match(facts.approval, /DRAFT/);
assert.equal(facts.fallback, FALLBACK);

for (const id of ["who-are-you", "who-made-you", "labyrinths", "afrolove", "dashcam", "preschool", "fiducial-fixer"]) {
  const item = topic(id);
  assert.ok(item.answer && item.patterns.length);
  assert.equal(item.answer.includes("http"), false);
}

const blob = JSON.stringify(facts);
assert.equal(blob.includes("http"), false, "facts must not invent links");
assert.deepEqual([...(new Set(blob.match(/\d+/g) || []))], ["119"], "the only number in the draft is Psalm 119");

assert.match(answerQuestion(facts, "What is the Labyrinths series?"), /Labyrinths/);
assert.match(answerQuestion(facts, "What is the Labyrinths series?"), /AfroLove/);
assert.match(answerQuestion(facts, "Tell me about AfroLove"), /Afro-love Shorts/);
assert.match(answerQuestion(facts, "Tell me about AfroLove"), /AraVersa Musica/);
assert.match(answerQuestion(facts, "Tell me about AfroLove"), /Amapiano/);
assert.match(answerQuestion(facts, "Who are you?"), /Entertainment Engineer/);
assert.match(answerQuestion(facts, "Are you a real person?"), /not a real person/);
assert.match(answerQuestion(facts, "Who made you?"), /David Young/);
assert.match(answerQuestion(facts, "What is Fiducial Fixer?"), /tech project/);
assert.match(answerQuestion(facts, "Any dashcam videos?"), /dashcam/);
assert.match(answerQuestion(facts, "Read me the preschool psalm"), /Psalm 119/);
assert.match(answerQuestion(facts, "Read me the preschool psalm"), /Genesis/);
assert.equal(answerQuestion(facts, "What is the weather in Accra?"), FALLBACK);
assert.match(answerQuestion(facts, "What is your phone number?"), /can't share private/);
assert.match(answerQuestion(facts, "hello"), /Akwaaba/);
assert.equal(answerQuestion(null, "hi"), FALLBACK);

assert.deepEqual(matchWake("hey auntie cece"), { matched: true, remainder: "" });
assert.equal(matchWake("hey aunty ceci").matched, true);
assert.equal(matchWake("auntie cc").matched, true);
assert.equal(matchWake("Hey, Auntie CeCe!").matched, true);
assert.equal(matchWake("hey auntie see see").matched, true);
assert.equal(matchWake("hey auntie ce ce").matched, true);
assert.equal(matchWake("hey anti cece").matched, true);
assert.deepEqual(matchWake("hey auntie cece what is labyrinths"), {
  matched: true,
  remainder: "what is labyrinths"
});
assert.equal(matchWake("hello there").matched, false);
assert.equal(matchWake("hey auntie").matched, false);
assert.equal(normalize("What's the Labyrinths series?"), "whats the labyrinths series");

const prompt = buildLivePrompt(facts);
assert.match(prompt, /David Young/);
assert.match(prompt, /Akwaaba/);
assert.match(prompt, new RegExp(FALLBACK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
assert.equal(prompt.includes("http"), false);

assert.match(recognitionGapMessage("missing"), /Firefox/);
assert.match(recognitionGapMessage("ios"), /iPhone/);
assert.match(recognitionGapMessage("denied"), /microphone/i);
assert.equal(recognitionGapMessage("ok"), "");

assert.equal(sanitizeWorkerUrl(""), "");
assert.equal(sanitizeWorkerUrl("https://auntie.example.workers.dev/"), "https://auntie.example.workers.dev");
assert.equal(
  sessionEndpoint("https://auntie.example.workers.dev"),
  "https://auntie.example.workers.dev/session"
);
assert.equal(
  sessionEndpoint("https://auntie.example.workers.dev/session"),
  "https://auntie.example.workers.dev/session"
);
assert.throws(() => sanitizeWorkerUrl("http://auntie.example.workers.dev"), /https/);
assert.throws(() => sanitizeWorkerUrl("https://user:secret@auntie.example.workers.dev"), /password/);
assert.throws(() => sanitizeWorkerUrl("https://auntie.example.workers.dev/?api_key=not-a-real-key"), /API keys/);

const voice = pickWarmVoice([
  { name: "Daniel", lang: "en-GB" },
  { name: "Google UK English Female", lang: "en-GB" }
]);
assert.equal(voice.name, "Google UK English Female");
assert.equal(pickWarmVoice([{ name: "Daniel", lang: "en-GB" }]), null);

const same = resamplePcm16(Int16Array.from([1, 2, 3]), 16000, 16000);
assert.equal(same.length, 3);
const down = downsampleFloatToPcm16(Float32Array.from([0, 0.5, -0.5, 1, -1, 0.25]), 48000, 16000);
assert.equal(down.length, 2);
assert.ok([...down].every((sample) => sample >= -32768 && sample <= 32767));
assert.ok(down[1] > 0);

const config = await readFile(path.join(root, "config.js"), "utf8");
assert.match(config, /LIVE_WORKER_URL:\s*""/);
assert.equal(/AIza[0-9A-Za-z_-]{10,}/.test(config), false);

async function walk(dir, files = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === ".wrangler") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, files);
    else files.push(full);
  }
  return files;
}

const secretPattern = /AIza[0-9A-Za-z_-]{10,}|GEMINI_API_KEY\s*=\s*["'][^"']+["']|SIMLI_API_KEY\s*=\s*["'][^"']+["']/;
for (const file of await walk(root)) {
  if (file.endsWith(".png") || file.endsWith(".jpg")) continue;
  const text = await readFile(file, "utf8");
  assert.equal(secretPattern.test(text), false, `possible secret in ${path.relative(root, file)}`);
}

console.log("engine tests passed");
