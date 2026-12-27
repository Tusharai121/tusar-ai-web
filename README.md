# TUSAR AI — Web App (PWA)

A separate, mobile-friendly Bengali & English AI chatbot Progressive Web App (PWA) with a dark black/navy and glowing purple design, browser `localStorage` chat history, Chrome **Add to Home Screen** support, and a **secure server-side Gemini API proxy** (no Firebase, no credit card, no API key exposed in frontend code).

> Your existing Android app (`app/`, `build.gradle.kts`, `settings.gradle.kts`) was left completely untouched.

## Features
- Exact **TUSAR AI** dark obsidian/navy & glowing purple design
- Bengali welcome message (`আসসালামু আলাইকুম! আমি TUSAR AI। আমাকে যেকোনো প্রশ্ন করতে পারো।`)
- `Auto` / `বাংলা` / `EN` language selector saved in `localStorage`
- Live streaming Gemini responses (`gemini-3.5-flash-lite` primary with fallback to `gemini-3.8-flash`)
- Secure server-side API proxy (`POST /api/chat` & `GET /api/health`) — API key stays strictly in `process.env.GEMINI_API_KEY`
- Browser `localStorage` chat history with live search, New Chat, Clear Chat, Delete Chat, and Clear All History
- Bouncing wave typing animation, blinking cursor, copy-to-checkmark button, code blocks with copy, and scroll-to-bottom button
- Installable PWA (`manifest.webmanifest`, `sw.js`, 192/512 PNG icons, and Chrome `Add to Home Screen` prompt)

## Publish Free (No Credit Card Required)

### Option A: Vercel (Recommended Free Shareable HTTPS URL)
1. Push the `tusar-ai-web/` folder to a GitHub repository.
2. Open [vercel.com](https://vercel.com), sign in with GitHub, and click **Add New → Project**.
3. Select your repository and set **Root Directory** to `tusar-ai-web` (if inside this monorepo).
4. Under **Environment Variables**, add:
   - Name: `GEMINI_API_KEY`
   - Value: *(your free key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey))*
5. Click **Deploy**.
6. Open the generated `https://*.vercel.app` link in **Chrome on your Android phone**, tap **Add to Home Screen** (or Chrome menu `⋮` → **Install app**).

### Option B: Render (Free Node Web Service)
1. Sign in at [render.com](https://render.com) with GitHub.
2. Click **New → Web Service**, choose your repo, set **Root Directory** to `tusar-ai-web`, **Start Command** to `node server.mjs`, and select the **Free** plan.
3. Add environment variable `GEMINI_API_KEY` with your free key from Google AI Studio.
4. Click **Create Web Service** and open the resulting `https://*.onrender.com` URL on your phone in Chrome.

## Local Test
```bash
cd tusar-ai-web
cp .env.example .env   # add your GEMINI_API_KEY inside .env
npm start              # http://localhost:3000
npm test               # run automated tests
```
