# Revathi Medicals — 100% Free WhatsApp Bot (Baileys)

Idhu **100% free (₹0 forever)** self-hosted WhatsApp bot — UltraMsg maari monthly charge illa!
Built specifically for **small credit customer groups** with built-in anti-ban safety.

## Built-in Safety Features
- **Serial queue** (one message at a time — never spam bursts)
- **Random 8–15 second delay** between messages
- **Daily cap:** `60` messages/day default (`MAX_DAILY_MESSAGES`)
- **Duplicate protection:** skips identical message to same phone within 60s
- **WhatsApp number check** before sending
- **Auto balance reply:** when a saved credit customer texts `"balance"` / `"பாக்கி"`, bot replies automatically with their total pending due + UPI ID (ignores unknown strangers!).

---

## Step 1: Start on Your Shop PC (1 Click)
1. Double-click **`start-bot.bat`** inside `whatsapp-bot/`.
2. First run automatically installs packages (`@whiskeysockets/baileys`, `qrcode`, `pino`, `dotenv`).
3. Browser opens **`http://localhost:3001/qr`**.
4. Phone WhatsApp -> **Linked Devices** -> **Link a Device** -> **Scan QR**.
5. Done! Session saves in `auth_info/` (next time auto-connects without QR!).

> **Important:** Use a **secondary/dedicated shop SIM** if possible, and keep `MAX_DAILY_MESSAGES` low (40–60/day) for known credit customers only.

---

## Step 2: Connect Your Vercel App to This Bot (Free HTTPS URL)
Since Vercel is on the cloud, use **Cloudflare Quick Tunnel (100% FREE, no card needed)**:
1. Download `cloudflared` for Windows (one-time) from Cloudflare.
2. Run:
   ```bash
   cloudflared tunnel --url http://localhost:3001
   ```
3. Copy the `https://xxxx.trycloudflare.com` URL it prints.
4. Set these environment variables in **Vercel Project Settings → Environment Variables** (and `.env.local` for local dev):
   ```
   WHATSAPP_BOT_URL=https://xxxx.trycloudflare.com
   WHATSAPP_BOT_API_KEY=<exact same BOT_API_KEY from whatsapp-bot/.env>
   ```
5. Redeploy Vercel! Now **New Bills, Payment Receipts, Bulk Reminders, Stock Arrivals, and Balance Auto-Reply** all run 100% automatically for free!

*(For 24×7 uptime without keeping shop PC on, run this exact `whatsapp-bot/` folder on an **Oracle Cloud Always Free VPS** with `pm2 start index.js --name revathi-wa-bot`.)*
