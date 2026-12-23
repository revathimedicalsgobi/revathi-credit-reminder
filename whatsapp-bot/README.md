# Revathi Medicals — 100% Free WhatsApp Bot (Render Free Tier + Shop PC)

Idhu **100% FREE (₹0, NO CREDIT CARD needed)** self-hosted Baileys WhatsApp bot with **anti-ban protection** and **Supabase persistent session storage** (so you scan QR **only once**, even on Render Free restarts!).

---

## Option A (Recommended, 24×7 Cloud, NO Credit Card): Render.com Free Tier
1. Sign up free at **[render.com](https://render.com)** with GitHub (no card required!).
2. Click **New + → Web Service** and select your repo: **`revathi-credit-reminder`**.
3. Configure:
   - **Root Directory:** `whatsapp-bot`
   - **Runtime:** `Node`
   - **Build Command:** `npm install --no-audit --no-fund`
   - **Start Command:** `node index.js`
   - **Instance Type:** **Free**
4. Add **Environment Variables**:
   - `BOT_API_KEY` = any long random password (copy & save it!)
   - `SUPABASE_URL` = your Supabase project URL (`https://xxxx.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` = your Supabase Service Role key
   - `APP_URL` = your live Vercel app URL (`https://your-app.vercel.app`)
   - `ENABLE_AUTO_REPLY` = `true`
   - `MIN_DELAY_MS` = `8000`
   - `MAX_DELAY_MS` = `15000`
   - `MAX_DAILY_MESSAGES` = `60`
   - `SHOP_NAME` = `Revathi Medicals and Distributors`
5. Click **Create Web Service**. After 1–2 minutes you get a permanent free HTTPS URL like `https://revathi-whatsapp-bot.onrender.com`.
6. Open **`https://revathi-whatsapp-bot.onrender.com/qr`** in your browser → scan with **WhatsApp → Linked Devices → Link a Device**.
   - Session saves automatically into Supabase (`WHATSAPP_BOT_SESSION`)!
7. **Keep awake 24×7 (Free, No Card):** Sign up at **[cron-job.org](https://cron-job.org)** → create a cronjob pinging `https://revathi-whatsapp-bot.onrender.com/health` **every 10 minutes**.
8. **Connect Vercel:** Add these 2 env vars in **Vercel → Project Settings → Environment Variables** and redeploy:
   - `WHATSAPP_BOT_URL` = `https://revathi-whatsapp-bot.onrender.com`
   - `WHATSAPP_BOT_API_KEY` = the exact same `BOT_API_KEY` from step 4!

---

## Option B (Shop PC Hours Only): Windows 1-Click
Double-click `start-bot.bat` (auto-installs packages and opens `http://localhost:3001/qr`). Put its shortcut in `shell:startup` to auto-start every morning!

---

## Built-in Safety Features
- Serial FIFO queue (never bursts)
- Random 8–15s delay between messages
- Daily cap (`60` msgs/day default)
- 60s duplicate message guard
- WhatsApp number existence check before sending
- Auto balance reply ONLY for saved credit customers (ignores unknown numbers!)
