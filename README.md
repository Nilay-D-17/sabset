# SabSet

**You run your business. SabSet remembers the rest.**

SabSet is a multilingual, voice-first AI business manager for owner-operated home businesses in India. The owner speaks naturally, in Hinglish, Hindi, Marathi or English. SabSet understands the update, links it to the right customer and order, confirms anything important, saves it as structured business memory, and answers questions from that memory.

Built by **Team Outliers** for the Wispr Scaler Hackathon, "India Runs on Voice" (Small Business track).

The name has two meanings: *"sab set"* ("everything is in order") and *subset*, a focused slice of India's MSMEs (individual and home-based owners often overlooked by business software).

It is built for exactly four kinds of business: **home bakers and cake decorators**, **tailors and home boutiques**, **customised gifting and handmade-product sellers**, and **tiffin and home-food services**. It uses one shared engine with category-specific order details.

**Demo video:** https://youtu.be/Rfxj51EXdJg (working prototype walkthrough, also submitted in the Round 2 form).
**Live prototype:** https://sabset.onrender.com
---

## Quick start (Docker)

```bash
docker compose up --build
```

Open **http://localhost:3000**. No API keys are needed: the app starts with a demo home bakery ("Priya's Bake House") and works fully in demo mode.

Data is stored in the Docker volume `sabset-data`, so it survives restarts. To wipe it, run `docker compose down -v`.

## Run locally without Docker

Requires Node.js **22.13 or newer** (SabSet uses Node's built-in SQLite).

```bash
npm install
npm run build
npm start          # http://localhost:3000
```

For development with hot reload: `npm run dev` (web on http://localhost:5173, API on port 3000).

Tests: `npm run build && npm test` runs the six demo scenarios plus edge cases against a throwaway database.

---

## Features

Everything below works end to end and persists in the database.

- **Voice-first assistant.** Tap the mic and speak, or type. It has distinct states for listening, understanding, asking, confirming, saving, done and error.
- **Confirmation slip.** Before anything important is saved, SabSet shows an "order slip" of what it understood. Details that weren't said read **"Not told yet"**, never a guess. Changes show old → new. You can **Edit** the slip, **Save** it or **Cancel**.
- **Clarifying questions.** If no customer name was given, or two customers or orders match, SabSet asks with tappable choices.
- **Customers and memory.** Each customer has a profile with contact details, order history, preferences, occasions, payments and follow-up history. SabSet avoids duplicate customers.
- **Enquiries and orders.** You can create, update and retrieve orders by voice. Updates change the existing order and keep a **change history** (old value, new value, and what you said). Statuses: New, Confirmed, In Progress, Ready, Delivered, Cancelled.
- **Things to do.** Dated tasks linked to customers, created by voice ("Kal subah Sunita ko call karna hai") or by hand.
- **Payments.** Advances and payments are linked to orders. Balances are calculated in code, not by the AI. An unrecorded order amount shows as **unknown, never zero**. A payment repeated within 15 minutes is flagged.
- **Customer retention.** Birthdays and anniversaries create follow-ups 30 days ahead, shown with the customer's last order and preferences. The owner chooses **Call**, **Mark done** or **Dismiss**. SabSet never messages customers itself.
- **Home screen.** Shows what to say, what is due today, payments to collect, who to reach out to, what's coming up and what was recently recorded.
- **Onboarding.** A conversational setup asks for your name, business name, business type and language, with voice input. Or you can explore the demo.
- **Installable.** It works as a PWA (add to home screen) and is built mobile-first.

## The six demo workflows

Open the assistant (the mic in the bottom bar, or "Ya type kijiye" on Home), then say or type these. They are also offered as tap-to-try examples.

1. **Create an order:** *Ek customer ko Saturday tak 2 kg chocolate cake chahiye, less sugar. Order add karo.* SabSet asks who it is for, then shows the slip, saves it and lists it in Orders.
2. **Customer history:** *Riya ka previous order kya tha?*
3. **Update an order:** *Meera ke cake ki delivery Saturday kar do.* The existing order changes and appears in its change history.
4. **Today's work:** *Aaj kaunse orders pending hain?*
5. **Record a payment:** *Meera ne 500 rupaye advance diye.* Balance: ₹1,400 − ₹500 = ₹900.
6. **Retention:** *Rahul ka birthday 15 December ko hai. Last year usne 1 kg less-sugar chocolate cake order kiya tha.* This creates Rahul, saves the birthday, keeps last year's order as context and shows a follow-up on Home that you can mark done.

To reset the demo, go to **More → Settings → Restore demo data**.

---

## Technology

| Layer | Choice |
|---|---|
| App | React 19 + TypeScript, built with Vite. Mobile-first PWA, no UI framework. Design tokens from the SabSet design system v1.3. |
| Server | Node.js 22 + Express 5 + TypeScript. It also serves the web app on the same port. |
| Database | SQLite through Node's built-in `node:sqlite` (no native build step), stored in `/data` |
| Validation | zod, for every API input and every AI output |
| Understanding | Google Gemini (`gemini-3.5-flash-lite` by default) via REST. Without a key, a built-in rule-based Hinglish reader (labelled "Demo understanding"). |
| Speech-to-text | Sarvam AI Saaras (`saaras:v3`, Roman-script output). Without a key, the browser's speech recognition (Chrome or Edge). |
| Text-to-speech | Sarvam AI Bulbul (`bulbul:v3`). Without a key, the browser's built-in voice. |
| Fonts | Manrope (headings and numbers), DM Sans (UI), Noto Sans Devanagari (Hindi and Marathi), all self-hosted |

### How the AI is used (and not used)

```
Voice → speech-to-text → understanding (Gemini or demo rules) → structured intent (validated)
      → customer/order matching (code) → clarify or confirm slip → database write (code)
      → answer built from saved records → optional spoken reply
```

The language model only extracts structured information from what was said. It **never writes to the database and never does money arithmetic**. Its JSON output is validated, and if it is invalid or the model is unreachable, SabSet falls back to demo understanding and says so. Answers are built from the stored records, so SabSet cannot invent a customer, order or payment.

Provider code is kept in `server/services/`: `llm.ts` (llmService), `speech.ts` (speech-to-text and text-to-speech services) and `business.ts` (business operations). Planning, matching, confirmation and answering live in `assistant.ts`.

---

## Environment variables

All are optional. Copy `.env.example` to `.env` and restart.

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | (empty) | Turns on AI understanding. Without it the app runs in demo mode. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.7-flash,gemini-3.8-flash` | Backup models tried in order when the main one is busy or unavailable |
| `AI_LIMIT_PER_IP_HOUR` | (off) | Public demos: calls per visitor per hour for AI understanding, speech-to-text and spoken replies. Over the limit, SabSet falls back to basic understanding and browser voice. |
| `AI_LIMIT_PER_DAY` | (off) | Public demos: calls per day across all visitors |
| `TRUST_PROXY` | (off) | Set to `1` behind a host such as Render so the limits work per visitor |
| `SARVAM_API_KEY` | (empty) | Turns on Sarvam speech-to-text and spoken replies |
| `SARVAM_STT_MODEL` | `saaras:v3` | Sarvam speech-to-text model |
| `SARVAM_STT_MODE` | `translit` | `translit` (Roman script) or `codemix` (Indic words in native script) |
| `SARVAM_TTS_MODEL` | `bulbul:v3` | Sarvam text-to-speech model |
| `SARVAM_TTS_SPEAKER` | `ritu` | Voice name (must match the model) |
| `PORT` | `3000` | Port the server listens on (the Compose file maps 3000:3000) |
| `APP_TIMEZONE` | `Asia/Kolkata` | Time zone used for "today", "kal" and weekdays |
| `DATA_DIR` | `./data` (`/data` in Docker) | Where the SQLite database is stored |

### Adding API keys, step by step

1. Get a **Gemini** key at <https://aistudio.google.com> → *Get API key*. On the free tier Google may use prompts to improve its products, so use demo data only.
2. Get a **Sarvam** key at <https://dashboard.sarvam.ai> (new accounts include free credits).
3. In the project folder, copy `.env.example` to a new file named `.env`.
4. Paste the keys after `GEMINI_API_KEY=` and `SARVAM_API_KEY=`, with no spaces or quotes.
5. Restart: `docker compose up --build` (or `npm start`).
6. In the app, **More → Settings** shows which providers are active. The assistant badge changes from "Demo understanding" to "AI understanding".

Keys stay on the server. They are never sent to the browser and `.env` is git-ignored.

---

## Port

The app is served on **port 3000**, bound to `0.0.0.0` inside the container. The Compose file maps it to `localhost:3000`.

## Known limitations

- **Languages.** Assistant replies are in Hinglish (Roman script) for Hindi and Hinglish users, and in English otherwise. Marathi speech is supported by Sarvam, but replies are in English for now. Demo understanding handles common Hinglish and English phrasing, not Marathi sentences; Marathi needs the Gemini key.
- **Not yet tested with real voices.** Speech accuracy for Hindi, Marathi, Hinglish, accents and noise has not been measured with real owners.
- **Live providers not verified end to end.** The Gemini and Sarvam integrations follow the providers' documentation but were not tested with real keys during the build. Without keys, everything runs on the tested fallbacks.
- **Browser speech.** Without a Sarvam key, voice input depends on the browser's speech recognition (best in Chrome or Edge, not available in Firefox), which uses the browser vendor's servers.
- **Names in Devanagari.** The same name written in two scripts (रिया / Riya) may not be matched as one customer.
- **Reminders are in-app only.** There are no phone notifications yet. Occasion follow-ups appear 30 days ahead, an assumption to validate with owners.
- **Earlier orders.** Orders mentioned from the past ("last year…") are saved without a date or amount, because none was said.
- **Single owner.** There is one business per installation, with no login, multi-device sync or backup, and no data export.
- **Tiffin workflows.** Subscriptions are recorded as orders with schedule and pause notes. Recurring billing is not built.

## Project structure

```
server/            Express API, database, demo data
  services/        assistant (planning), business (operations), intents (schemas),
                   rules (demo understanding), llm (Gemini), speech (Sarvam)
  tests/           scenario tests (node:test)
web/               React PWA
  public/brand/    SabSet logo files from the official logo kit
  src/screens/     Home, Assistant, Orders, Customers, More, Onboarding
```

## Brand

Colours, type and logo follow the SabSet Design System v1.3 and Logo Standards (Deep Tulsi `#203B32`, Digital Lime `#D9EF96`, Fresh Mint `#9DE4BE`). Logo files are the supplied SVG and PNG assets, used without alteration.
