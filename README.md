# Hey Auntie CeCe

Talk with Auntie CeCe, David Young's warm Ghanaian **Entertainment Engineer**.

The site is a static page: HTML, CSS, and JavaScript, with no build step. It is meant to be published from the root of the `main` branch.

**Live site:** [https://nyamebadav.github.io/auntie-cece-live/](https://nyamebadav.github.io/auntie-cece-live/)

After this project is on `main`, turn on GitHub Pages if it is not already: **Settings → Pages → Deploy from a branch → `main` → `/ (root)`**. Pages on the free GitHub plan is enough. Do not buy a custom domain for this.

## Free mode and live mode

**Free mode is the default.** It needs no accounts and no API keys. The page answers from `persona/facts.json` on the device, speaks with the browser's own voice (`speechSynthesis`), and listens with the browser's speech recognition when that exists. A gold ring around Auntie CeCe's portrait breathes while she waits and pulses while she speaks. Captions show what she says.

**Live mode stays off** until a Cloudflare Worker address is saved. The worker (in `worker/`, not deployed) holds the API keys and hands the browser a short-lived Gemini token and a short-lived Simli token. The browser then uses Gemini Live for native-audio conversation and Simli for a lip-synced face. Keys are never written into the page.

If live mode cannot start, or drops mid-conversation, Auntie CeCe says so and keeps answering in free mode.

Both modes share the same visit rules:

- The wake phrase is **“Hey Auntie CeCe”**. Close hearings count too, such as “hey aunty ceci” and “auntie cc”.
- **Tap to talk** starts a visit when the browser cannot keep a wake word armed. You can also type.
- After the wake phrase, the microphone stays open for a conversation.
- About **30 seconds** of silence ends the visit and she listens for the wake phrase again.
- A visit lasts at most **10 minutes**, then she says goodbye.
- The page does not open a live call just because it is sitting there. Tokens are requested only after you tap or use the wake phrase, so idle time does not spend Simli minutes.

### Browsers

Speech recognition is the Chrome and Edge feature (`SpeechRecognition` / `webkitSpeechRecognition`). Firefox does not offer it, and iPhone and iPad limit always-on listening. The page says so, and typing still works. A warm English female voice is used for free-mode speech when the browser has one.

The first tap is what lets the browser use the microphone. The page does not ask for the camera.

## To enable live mode (all free signups)

Do these only if you want live voice. Free mode already works if you skip them. Spend nothing: do not add a card, do not turn on billing, and do not pick a paid plan.

### 1. Google AI Studio API key

1. Sign in at [Google AI Studio](https://aistudio.google.com/) with a free account.
2. Create an API key. Do **not** enable billing and do not attach a paid Google Cloud billing account.
3. **Free-tier content may be used by Google to improve products.** Read [Gemini API terms](https://ai.google.dev/gemini-api/terms) before you create the key. If you do not want conversations used that way, leave live mode off. Free mode never sends a question to Google.
4. Confirm the live model (`gemini-4-live` in `worker/wrangler.toml`) is offered on the free tier on the day you deploy. If AI Studio says that model needs a paid plan, stop. Leave `LIVE_WORKER_URL` empty.

### 2. Simli free account (about 50 minutes a month)

1. Create a free Simli account. Do not enter a card.
2. Copy the API key from the Simli dashboard.
3. The free plan is about **50 minutes a month**, one session at a time, and **template faces only**. The face id already in `wrangler.toml` is Simli's public template from their docs. The talking face will **not** be the portrait of Auntie CeCe.
4. Simli counts connected minutes (a session they start is at least about a minute). This site caps a visit at 10 minutes and ends it after 30 seconds of silence, and it does not connect until you call her. That keeps a forgotten tab from using the month's minutes. If the minutes run out, leave them run out. Do not add a card to buy more.

### 3. Cloudflare free account

1. Create a free Cloudflare account. Stay on the free Workers plan.
2. Deploy the worker by following [worker/README.md](worker/README.md). The short version:

   ```bash
   cd worker
   npx wrangler login
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put SIMLI_API_KEY
   npx wrangler deploy
   ```

   Paste each key only when Wrangler asks. Do not commit them, and do not paste them into `config.js` or any file in this repo.
3. Copy the `https://….workers.dev` address.

### 4. Point the site at the worker

On the published site, open **Settings**, paste the worker address (https, no `?key=`, no password), and save. That address is remembered in this browser only.

Or set `LIVE_WORKER_URL` in `config.js` to that same address and push. An empty string keeps live mode off.

Then tap to talk, or say “Hey Auntie CeCe”, on the GitHub Pages site. The first time, allow the microphone.

## What would need payment

These are **not** required. Leave them alone unless you decide to pay.

- **A lip-synced face of this portrait.** Simli's free plan does not include custom avatars. Their Hobby plan is **$10 a month** and includes one custom avatar generation a month (prices checked against Simli's pricing page). The portrait in `assets/auntie-cece.png` is **256×256**. Simli asks for a photo at least **512×512**, so this file is too small to upload even on a paid plan. You would need a larger original photo, then a paid Simli plan, then you would replace `SIMLI_FACE_ID` and deploy the worker again. Until then, live mode uses the template face inside the call frame. Free mode always shows Auntie CeCe's portrait.
- **More than the free Gemini or Simli allowance.** Do not turn on Google billing and do not add a Simli card. If a free quota runs out, live mode should fail and the page falls back to free mode.
- **A paid Cloudflare plan, a custom domain, or a paid Gemini voice.** This project uses the free Workers plan, GitHub's free Pages hosting, and the built-in voice name `Kore`. Custom voice replication is a paid Gemini feature. Do not enable it.

Simli has mentioned signup credit on the free plan. Do not spend that credit on a plan upgrade unless Simli's own screen says you will not be charged. Do not type a card number to “use” the credit.

## Personality and facts

`persona/personality.md` is who she is: a warm Ghanaian auntie, playful and encouraging, short spoken sentences, a little Twi (`Akwaaba`, `Medaase`). She is a character David made. She does not pretend to be a human beyond that, and she does not share private information.

`persona/facts.json` is marked **DRAFT** for David's approval. Free mode will only speak answers that are written in that file. The topics in the draft are:

- Labyrinths — David's ambient / relaxation video series on his AfroLove channel
- AfroLove — the YouTube channels Afro-love, Afro-love Shorts, and AraVersa Musica; music that blends Ghanaian and Nigerian Afrobeats, highlife, and Amapiano, in English, Pidgin, and Twi
- Dashcam videos — David's dashcam projects, kept general
- Preschool recordings — English and Twi readings of Genesis and lines from Psalm 119 for children's learning
- Fiducial Fixer — one of David's tech projects, kept general
- Who she is, and that David Young made her

Anything else gets: “I don't know that one yet, ask David.” The draft does not invent episode counts, dates, or links. Change the wording in `facts.json` when you approve it. Live mode sends those same facts to Gemini as the system instruction and tells the model not to add specifics.

## Run it on your computer

No install. From this folder:

```bash
python3 -m http.server 8080
```

Open [http://localhost:8080](http://localhost:8080). Do not open `index.html` as a file on disk; the page loads `persona/facts.json` over HTTP.

`node tests/engine.test.mjs` checks the wake phrase, the answer file, and that no API key has been committed.

## Layout

| Path | What it is |
| --- | --- |
| `index.html`, `css/`, `js/` | The site |
| `config.js` | `LIVE_WORKER_URL`, empty by default |
| `assets/auntie-cece.png` | Portrait |
| `persona/` | Personality brief and draft facts |
| `worker/` | Token worker, not deployed |
