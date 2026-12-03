# Token worker

This Cloudflare Worker mints a short-lived Gemini Live token and a short-lived Simli session token. The browser talks to Gemini and Simli directly after that. The API keys never go in the website.

It is **not deployed**. Nothing in this folder runs until you choose to deploy it, and the website works without it.

The only browser origin allowed to call `POST /session` is `https://nyamebadav.github.io`.

## Secrets

`wrangler.toml` holds plain settings only (model name, voice name, Simli face id). It must never contain a key.

Set the keys as Worker secrets. Wrangler prompts you to paste each one. Do not put them in a file you commit.

- `GEMINI_API_KEY` — Google AI Studio key
- `SIMLI_API_KEY` — Simli key

For a local `wrangler dev` session you can copy `.dev.vars.example` to `.dev.vars` and fill it in. `.dev.vars` is gitignored. Leave the example file blank.

## Deploy (free Cloudflare plan)

1. Create a Cloudflare account and stay on the free plan. Do not add a paid Workers plan.
2. Install Node.js if you don't have it.
3. From this `worker` directory, log in:

   ```bash
   npx wrangler login
   ```

4. Save the two secrets. Paste each key when asked. Do not echo them into the terminal history on purpose, and do not write them into `wrangler.toml`.

   ```bash
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put SIMLI_API_KEY
   ```

5. Check `wrangler.toml`. `SIMLI_FACE_ID` is Simli's public template face so a free account can start a session. It is **not** Auntie CeCe's portrait. Leave it unless you have your own face id.
6. Deploy:

   ```bash
   npx wrangler deploy
   ```

7. Open the `https://….workers.dev` URL Cloudflare prints. You should see a short plain-text note that the secrets are set (`yes` / `no`). It does not print the keys.
8. On the website, open Settings and paste that `https://….workers.dev` address, with no key and no `?query`. Save. Live mode is then ready in that browser.

   You can instead put the same address in `config.js` as `LIVE_WORKER_URL` and push that. The address is not a secret, but leaving it empty keeps live mode off for everyone until they save it in Settings.

9. Say “Hey Auntie CeCe” or tap to talk on `https://nyamebadav.github.io/auntie-cece-live/`. The page asks this worker for tokens and opens the call. If the worker, Gemini, or Simli fails, the page stays in free mode and says so.

Calls from any other website origin are rejected. A local preview on your computer is a different origin, so live mode is meant to be tried on the GitHub Pages site.

## What the worker will not do

- It does not log the keys.
- It does not accept a key from the browser. If a request body looks like it contains one, the worker refuses it.
- It does not proxy the audio. Audio goes from the browser to Gemini, and Gemini's audio goes from the browser to Simli.
