import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  jidNormalizedUser,
  downloadMediaMessage,
} from '@whiskeysockets/baileys';
import { useSupabaseAuthState } from './supabase-auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

const PORT = Number(process.env.PORT || 3001);
const BOT_API_KEY = (process.env.BOT_API_KEY || '').trim();
// Anti-ban defaults: 30s–40s randomized gap between EVERY queued message
const MIN_DELAY_MS = Math.max(10000, Number(process.env.MIN_DELAY_MS || 30000));
const MAX_DELAY_MS = Math.max(MIN_DELAY_MS + 1000, Number(process.env.MAX_DELAY_MS || 40000));
const MAX_DAILY_MESSAGES = Math.max(1, Number(process.env.MAX_DAILY_MESSAGES || 80));
const ENABLE_AUTO_REPLY = String(process.env.ENABLE_AUTO_REPLY || 'true').toLowerCase() === 'true';
const APP_URL = (process.env.APP_URL || '').replace(/\/+$/, '');
const AUTO_REPLY_COOLDOWN_MS = Math.max(15000, Number(process.env.AUTO_REPLY_COOLDOWN_MS || 60000));
const SHOP_NAME = process.env.SHOP_NAME || 'Revathi Medicals and Distributors';
const OWNER_WHATSAPP_NUMBER = normalizePhone(process.env.OWNER_WHATSAPP_NUMBER || '919698455732');
const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
// AUTH_MODE: 'local' (Shop PC = Linked Device #1) | 'supabase' (Render = Linked Device #2) | 'auto'
const AUTH_MODE = String(process.env.AUTH_MODE || 'auto').toLowerCase();
const USE_SUPABASE_AUTH =
  AUTH_MODE === 'supabase'
    ? Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY)
    : AUTH_MODE === 'local'
    ? false
    : Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const AUTH_DIR = path.join(__dirname, 'auth_info');
const NODE_LABEL = process.env.NODE_LABEL || (USE_SUPABASE_AUTH ? 'Render Cloud' : 'Shop PC');

if (!USE_SUPABASE_AUTH && !fs.existsSync(AUTH_DIR)) {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
}

let activeAuthController = null;

const logger = pino({ level: process.env.LOG_LEVEL || 'warn' });

let sock = null;
let connectionState = 'starting'; // starting | connecting | qr_ready | connected | disconnected | logged_out
let latestQrDataUrl = null;
let connectedPhone = null;
let lastError = null;
let reconnectTimer = null;

// Anti-ban queue & stats state
const sendQueue = [];
let isProcessingQueue = false;
function getIstDateString() {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

let sentTodayDate = getIstDateString();
let sentTodayCount = 0;
const recentFingerprints = new Map(); // fingerprint -> timestamp (60s dedupe)
const autoReplyCooldowns = new Map(); // phone -> timestamp
const awaitingScreenshotPhones = new Map(); // phone -> expiresAt timestamp (24h)

function resetDailyCounterIfNeeded() {
  const today = getIstDateString();
  if (today !== sentTodayDate) {
    sentTodayDate = today;
    sentTodayCount = 0;
    recentFingerprints.clear();
  }
}

function normalizePhone(phone) {
  let digits = String(phone || '').replace(/[^\d]/g, '');
  if (digits.length === 10) digits = '91' + digits;
  if (digits.length === 11 && digits.startsWith('0')) digits = '91' + digits.slice(1);
  return digits;
}

function randomDelayMs(customMinMs, customMaxMs) {
  const minMs =
    typeof customMinMs === 'number' && Number.isFinite(customMinMs)
      ? Math.max(10000, Math.min(180000, customMinMs))
      : MIN_DELAY_MS;
  const maxMs =
    typeof customMaxMs === 'number' && Number.isFinite(customMaxMs)
      ? Math.max(minMs + 1000, Math.min(240000, customMaxMs))
      : Math.max(minMs + 1000, MAX_DELAY_MS);
  return Math.floor(minMs + Math.random() * (maxMs - minMs));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBalanceQuery(text) {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean || clean.length > 80) return false;
  return /^(hi\s+|hello\s+)?(balance|bal|due|pending|statement|bill|paaki|pakki|bakki|baki|kadan|kanakku|பாக்கி|கணக்கு|பில்|பேலன்ஸ்|நிலுவை)/i.test(clean);
}

function isAlreadyPaidReply(text) {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean || clean.length > 80) return false;
  return /^(1|1️⃣|already\s*paid|i\s*(have\s*)?paid|paid(\s+already|\s+now|\s+today)?|payment\s*(done|sent|completed)|done|sent|transferred|gpay\s*done|phonepe\s*done|பணம்\s*கட்டிட்டேன்|கட்டிட்டேன்|அனுப்பிட்டேன்|செலுத்திவிட்டேன்|கட்டியாச்சு)\b/i.test(
    clean
  );
}

function isWillPayReply(text) {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean || clean.length > 80) return false;
  return /^(2|2️⃣|i\s*will\s*pay|will\s*pay(\s+soon|\s+later|\s+tomorrow)?|pay\s*(later|soon|tomorrow)|tomorrow|evening|later|ok\s*i\s*will\s*pay|கட்டுறேன்|செலுத்துவேன்|நாளைக்கு|பிறகு)\b/i.test(
    clean
  );
}

function looksLikePaymentCaption(text) {
  const clean = String(text || '').trim().toLowerCase();
  return /(paid|payment|gpay|phonepe|paytm|upi|utr|txn|transaction|ref|done|sent|screenshot|பணம்|கட்டிட்டேன்|அனுப்பிட்டேன்)/i.test(
    clean
  );
}

function isAuthorized(req) {
  if (!BOT_API_KEY) return true;
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const keyHeader = String(req.headers['x-api-key'] || '').trim();
  const provided = bearer || keyHeader;
  if (!provided) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(BOT_API_KEY));
  } catch {
    return false;
  }
}

function extractTextFromMessage(message) {
  if (!message) return '';
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    ''
  );
}

async function notifyAppIncomingEvent({ phone, eventType, messageText, hasImage = false }) {
  if (!APP_URL) return null;
  try {
    const res = await fetch(`${APP_URL}/api/whatsapp/incoming-event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(BOT_API_KEY ? { 'x-bot-key': BOT_API_KEY } : {}),
      },
      body: JSON.stringify({ phone, eventType, messageText, hasImage }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn('[INCOMING EVENT] App notify skipped:', err?.message || err);
    return null;
  }
}

async function sendDirectInternalMessage(toPhone, text, imageDataUrl = null, source = 'auto-reply') {
  const cleanTo = normalizePhone(toPhone);
  if (!cleanTo || cleanTo.length < 10) return;
  enqueueMessage({
    to: cleanTo,
    message: text,
    image: imageDataUrl,
    caption: text,
    source,
    priority: 'high',
  }).catch((err) => console.warn('[INTERNAL SEND]', err?.message || err));
}

async function handleIncomingAutoReply(msg) {
  try {
    if (!ENABLE_AUTO_REPLY) return;
    if (!msg?.message || msg.key?.fromMe) return;

    const remoteJid = msg.key?.remoteJid || '';
    if (!remoteJid.endsWith('@s.whatsapp.net')) return;

    const senderPhone = remoteJid.replace('@s.whatsapp.net', '').replace(/:\d+$/, '');
    const text = extractTextFromMessage(msg.message);
    const hasImage = Boolean(msg.message?.imageMessage);
    const awaitingUntil = awaitingScreenshotPhones.get(senderPhone) || 0;
    const isAwaitingScreenshot = awaitingUntil > Date.now();

    // 1. Payment screenshot image (when customer previously replied "1 - Already Paid" OR captioned as payment)
    if (hasImage && (isAwaitingScreenshot || looksLikePaymentCaption(text))) {
      awaitingScreenshotPhones.delete(senderPhone);
      let screenshotDataUrl = null;
      try {
        const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger });
        const mime = msg.message?.imageMessage?.mimetype || 'image/jpeg';
        screenshotDataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
      } catch (err) {
        console.warn('[SCREENSHOT DOWNLOAD]', err?.message || err);
      }

      const appRes = await notifyAppIncomingEvent({
        phone: senderPhone,
        eventType: 'PAYMENT_SCREENSHOT',
        messageText: text || '',
        hasImage: Boolean(screenshotDataUrl),
      });

      const customerAck =
        appRes?.reply ||
        `நன்றி! ✅ உங்கள் Payment Screenshot கிடைத்தது. சரிபார்த்து விரைவில் ரசீது (Receipt) அனுப்புகிறோம்! 🙏\n\n— *${SHOP_NAME}*`;
      sendDirectInternalMessage(senderPhone, customerAck, null, 'screenshot-ack');

      const ownerPhone = appRes?.ownerPhone || OWNER_WHATSAPP_NUMBER;
      const ownerAlert =
        appRes?.ownerAlertText ||
        `✅ *PAYMENT SCREENSHOT RECEIVED!*\n\n📞 *Phone:* +${senderPhone}${text ? `\n📝 *Note:* ${text}` : ''}\n\n👉 சரிபார்த்து App-ல் *Mark Paid* செய்யவும்!`;
      if (ownerPhone && ownerPhone !== senderPhone) {
        sendDirectInternalMessage(ownerPhone, ownerAlert, screenshotDataUrl, 'owner-alert');
      }
      return;
    }

    // 2. Customer replied "1" / "Already Paid"
    if (isAlreadyPaidReply(text)) {
      awaitingScreenshotPhones.set(senderPhone, Date.now() + 24 * 60 * 60 * 1000);
      const appRes = await notifyAppIncomingEvent({
        phone: senderPhone,
        eventType: 'REPLY_ALREADY_PAID',
        messageText: text,
      });

      const askScreenshotReply =
        appRes?.reply ||
        `நன்றி! 🙏\n\nஉங்கள் *Payment Screenshot* (GPay / PhonePe / Paytm / UPI) அல்லது *Transaction ID*-ஐ இங்கே அனுப்பவும்.\n\n📸 *Kindly send your payment screenshot here.*\nசரிபார்த்ததும் உடனே ரசீது அனுப்புகிறோம்! ✅\n\n— *${SHOP_NAME}*`;
      sendDirectInternalMessage(senderPhone, askScreenshotReply, null, 'ask-screenshot');

      const ownerPhone = appRes?.ownerPhone || OWNER_WHATSAPP_NUMBER;
      if (appRes?.ownerAlertText && ownerPhone && ownerPhone !== senderPhone) {
        sendDirectInternalMessage(ownerPhone, appRes.ownerAlertText, null, 'owner-alert');
      }
      return;
    }

    // 3. Customer replied "2" / "I will Pay"
    if (isWillPayReply(text)) {
      const appRes = await notifyAppIncomingEvent({
        phone: senderPhone,
        eventType: 'REPLY_WILL_PAY',
        messageText: text,
      });

      const willPayReply =
        appRes?.reply ||
        `நன்றி! 🙏 உங்கள் பதிலைப் பதிவு செய்துவிட்டோம். பணம் செலுத்தியதும் *"1"* அல்லது *Payment Screenshot* அனுப்பவும்.\n\n— *${SHOP_NAME}*`;
      sendDirectInternalMessage(senderPhone, willPayReply, null, 'will-pay-ack');

      const ownerPhone = appRes?.ownerPhone || OWNER_WHATSAPP_NUMBER;
      if (appRes?.ownerAlertText && ownerPhone && ownerPhone !== senderPhone) {
        sendDirectInternalMessage(ownerPhone, appRes.ownerAlertText, null, 'owner-alert');
      }
      return;
    }

    // 4. Customer sent a Transaction ID / UTR text while awaiting screenshot
    if (isAwaitingScreenshot && text && /(utr|txn|ref|id|\b\d{10,16}\b)/i.test(text)) {
      awaitingScreenshotPhones.delete(senderPhone);
      const appRes = await notifyAppIncomingEvent({
        phone: senderPhone,
        eventType: 'PAYMENT_SCREENSHOT',
        messageText: text,
        hasImage: false,
      });
      if (appRes?.reply) {
        sendDirectInternalMessage(senderPhone, appRes.reply, null, 'txn-ack');
      }
      const ownerPhone = appRes?.ownerPhone || OWNER_WHATSAPP_NUMBER;
      if (appRes?.ownerAlertText && ownerPhone && ownerPhone !== senderPhone) {
        sendDirectInternalMessage(ownerPhone, appRes.ownerAlertText, null, 'owner-alert');
      }
      return;
    }

    // 5. Existing Auto Balance Inquiry Reply (ONLY for saved credit customers!)
    if (!APP_URL || !isBalanceQuery(text)) return;

    const lastReply = autoReplyCooldowns.get(senderPhone) || 0;
    if (Date.now() - lastReply < AUTO_REPLY_COOLDOWN_MS) return;

    resetDailyCounterIfNeeded();
    if (sentTodayCount >= MAX_DAILY_MESSAGES) return;

    const lookupUrl = `${APP_URL}/api/whatsapp/balance-lookup?phone=${encodeURIComponent(senderPhone)}`;
    const res = await fetch(lookupUrl, {
      headers: BOT_API_KEY ? { 'x-bot-key': BOT_API_KEY } : {},
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return;
    const data = await res.json();
    if (!data?.reply) return;

    autoReplyCooldowns.set(senderPhone, Date.now());
    sendDirectInternalMessage(senderPhone, data.reply, null, 'balance-reply');
  } catch (err) {
    console.warn('[AUTO-REPLY] Skip:', err?.message || err);
  }
}

function buildImagePayload(imageInput) {
  if (!imageInput || typeof imageInput !== 'string') return null;
  if (imageInput.startsWith('data:')) {
    const match = imageInput.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    return { buffer: Buffer.from(match[2], 'base64'), mimetype: match[1] || 'image/jpeg' };
  }
  if (/^https?:\/\//i.test(imageInput)) {
    return { url: imageInput };
  }
  return { buffer: Buffer.from(imageInput, 'base64'), mimetype: 'image/jpeg' };
}

async function processQueue() {
  if (isProcessingQueue) return;
  isProcessingQueue = true;

  try {
    while (sendQueue.length > 0) {
      resetDailyCounterIfNeeded();
      const job = sendQueue.shift();
      if (!job) continue;

      if (sentTodayCount >= MAX_DAILY_MESSAGES && job.source !== 'owner-alert') {
        job.reject(
          new Error(`Daily safety limit (${MAX_DAILY_MESSAGES} messages) reached. Try again tomorrow.`)
        );
        continue;
      }

      if (!sock || connectionState !== 'connected') {
        job.reject(new Error('WhatsApp bot is not connected. Scan QR at /qr first.'));
        continue;
      }

      try {
        const cleanPhone = normalizePhone(job.to);
        if (!cleanPhone || cleanPhone.length < 10) {
          throw new Error(`Invalid phone number: ${job.to}`);
        }

        const [check] = await sock.onWhatsApp(cleanPhone);
        if (!check?.exists) {
          throw new Error(`Phone number +${cleanPhone} is not registered on WhatsApp`);
        }

        const jid = check.jid || `${cleanPhone}@s.whatsapp.net`;

        // Brief natural typing indicator
        try {
          await sock.sendPresenceUpdate('composing', jid);
          await sleep(1800);
          await sock.sendPresenceUpdate('paused', jid);
        } catch {
          // Optional
        }

        let sentMsg;
        const imgPayload = buildImagePayload(job.image);
        if (imgPayload) {
          const media = imgPayload.url ? { url: imgPayload.url } : imgPayload.buffer;
          sentMsg = await sock.sendMessage(jid, {
            image: media,
            caption: job.caption || job.message || '',
            mimetype: imgPayload.mimetype || 'image/jpeg',
          });
        } else {
          sentMsg = await sock.sendMessage(jid, {
            text: job.message,
          });
        }

        sentTodayCount += 1;
        console.log(`[SENT ${sentTodayCount}/${MAX_DAILY_MESSAGES}] -> +${cleanPhone} (${job.source || 'api'})`);
        job.resolve({
          success: true,
          messageId: sentMsg?.key?.id || `baileys_${Date.now()}`,
          status: 'sent',
          sentToday: sentTodayCount,
          dailyLimit: MAX_DAILY_MESSAGES,
        });
      } catch (err) {
        console.error('[SEND ERROR]', err?.message || err);
        job.reject(err);
      }

      // Human-like 30s–40s anti-ban delay between queued messages (fast 3s for urgent interactive replies/owner alerts)
      if (sendQueue.length > 0) {
        const nextJob = sendQueue[0];
        const fastSources = new Set([
          'owner-alert',
          'ask-screenshot',
          'screenshot-ack',
          'will-pay-ack',
          'txn-ack',
          'balance-reply',
        ]);
        const waitMs = fastSources.has(nextJob?.source)
          ? 3000
          : randomDelayMs(nextJob?.delayMinMs, nextJob?.delayMaxMs);
        console.log(`[ANTI-BAN WAIT] Waiting ${(waitMs / 1000).toFixed(1)}s before next message...`);
        await sleep(waitMs);
      }
    }
  } finally {
    isProcessingQueue = false;
  }
}

function enqueueMessage({ to, message, image, caption, source = 'api', priority = 'normal', delayMinMs, delayMaxMs }) {
  resetDailyCounterIfNeeded();

  const cleanPhone = normalizePhone(to);
  const bodyKey = String(message || caption || '').slice(0, 120);
  const fingerprint = crypto
    .createHash('sha1')
    .update(`${cleanPhone}|${bodyKey}|${image ? 'img' : 'txt'}`)
    .digest('hex');

  const lastSeen = recentFingerprints.get(fingerprint) || 0;
  if (Date.now() - lastSeen < 60_000 && source !== 'owner-alert') {
    return Promise.resolve({
      success: true,
      messageId: 'deduped_skipped',
      status: 'skipped_duplicate',
    });
  }
  recentFingerprints.set(fingerprint, Date.now());

  if (recentFingerprints.size > 500) {
    const cutoff = Date.now() - 120_000;
    for (const [k, t] of recentFingerprints.entries()) {
      if (t < cutoff) recentFingerprints.delete(k);
    }
  }

  return new Promise((resolve, reject) => {
    const job = { to: cleanPhone, message, image, caption, source, delayMinMs, delayMaxMs, resolve, reject };
    if (priority === 'high') {
      sendQueue.unshift(job);
    } else {
      sendQueue.push(job);
    }
    processQueue();
  });
}

function enqueueMessageAsync({ to, message, image, caption, source = 'batch', delayMinMs, delayMaxMs }) {
  resetDailyCounterIfNeeded();
  const cleanPhone = normalizePhone(to);
  const queuePosition = sendQueue.length + 1;
  const effMinMs =
    typeof delayMinMs === 'number' && Number.isFinite(delayMinMs) ? Math.max(10000, delayMinMs) : MIN_DELAY_MS;
  const effMaxMs =
    typeof delayMaxMs === 'number' && Number.isFinite(delayMaxMs)
      ? Math.max(effMinMs, delayMaxMs)
      : Math.max(effMinMs, MAX_DELAY_MS);
  const avgDelaySec = Math.round((effMinMs + effMaxMs) / 2000);
  const estimatedWaitSeconds = (queuePosition - 1) * avgDelaySec;

  // Fire-and-forget enqueue with error logging so HTTP returns immediately (zero Vercel timeout!)
  enqueueMessage({ to: cleanPhone, message, image, caption, source, delayMinMs: effMinMs, delayMaxMs: effMaxMs }).catch((err) => {
    console.error(`[ASYNC QUEUE ERROR] -> +${cleanPhone}:`, err?.message || err);
  });

  return {
    success: true,
    queued: true,
    messageId: `queued_${Date.now()}_${queuePosition}`,
    queuePosition,
    estimatedWaitSeconds,
    status: 'queued',
  };
}

async function startWhatsApp() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  connectionState = 'connecting';
  lastError = null;

  try {
    let state;
    let saveCreds;
    if (USE_SUPABASE_AUTH) {
      const sbAuth = await useSupabaseAuthState({
        supabaseUrl: SUPABASE_URL,
        serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
      });
      state = sbAuth.state;
      saveCreds = sbAuth.saveCreds;
      activeAuthController = sbAuth;
    } else {
      const fileAuth = await useMultiFileAuthState(AUTH_DIR);
      state = fileAuth.state;
      saveCreds = fileAuth.saveCreds;
      activeAuthController = null;
    }

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      printQRInTerminal: false,
      browser: [`Revathi Medicals (${NODE_LABEL})`, 'Chrome', '1.0.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        connectionState = 'qr_ready';
        try {
          latestQrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
        } catch (err) {
          console.error('QR generation failed:', err);
        }
        console.log(`\n[QR READY - ${NODE_LABEL}] Open http://localhost:${PORT}/qr and scan with WhatsApp!\n`);
      }

      if (connection === 'open') {
        connectionState = 'connected';
        latestQrDataUrl = null;
        lastError = null;
        const me = sock?.user?.id ? jidNormalizedUser(sock.user.id) : '';
        connectedPhone = me ? me.replace('@s.whatsapp.net', '') : null;
        console.log(`[CONNECTED - ${NODE_LABEL}] WhatsApp bot linked to +${connectedPhone || 'unknown'}!`);
        if (USE_SUPABASE_AUTH && activeAuthController?.flush) {
          activeAuthController.flush().catch(() => {});
        }
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        connectedPhone = null;

        if (isLoggedOut) {
          connectionState = 'logged_out';
          lastError = 'Logged out from WhatsApp. Clearing session and generating fresh QR...';
          console.warn(`[LOGGED OUT - ${NODE_LABEL}] Clearing session for fresh QR...`);
          try {
            if (USE_SUPABASE_AUTH && activeAuthController?.clearSession) {
              await activeAuthController.clearSession();
            } else {
              fs.rmSync(AUTH_DIR, { recursive: true, force: true });
              fs.mkdirSync(AUTH_DIR, { recursive: true });
            }
          } catch {}
          reconnectTimer = setTimeout(startWhatsApp, 3000);
        } else {
          connectionState = 'disconnected';
          lastError = lastDisconnect?.error?.message || `Disconnected (code ${statusCode || 'unknown'})`;
          console.warn(`[DISCONNECTED - ${NODE_LABEL}] ${lastError}. Reconnecting in 5s...`);
          reconnectTimer = setTimeout(startWhatsApp, 5000);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const msg of messages || []) {
        await handleIncomingAutoReply(msg);
      }
    });
  } catch (err) {
    connectionState = 'disconnected';
    lastError = err?.message || 'Startup error';
    console.error('[STARTUP ERROR]', lastError);
    reconnectTimer = setTimeout(startWhatsApp, 8000);
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const maxBytes = 10 * 1024 * 1024;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function renderQrHtml() {
  resetDailyCounterIfNeeded();
  const isConnected = connectionState === 'connected';
  const badgeColor = isConnected ? '#007A33' : connectionState === 'qr_ready' ? '#E67E22' : '#64748b';
  const autoRefresh = isConnected ? '' : '<meta http-equiv="refresh" content="3" />';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${autoRefresh}
  <title>${SHOP_NAME} — ${NODE_LABEL}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 16px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 28px; max-width: 420px; width: 100%; text-align: center; box-shadow: 0 12px 30px rgba(15,23,42,0.08); }
    .badge { display: inline-block; padding: 6px 14px; border-radius: 999px; color: #fff; background: ${badgeColor}; font-weight: 800; font-size: 12px; letter-spacing: 0.05em; text-transform: uppercase; }
    .qr { border: 2px solid #007A33; border-radius: 16px; padding: 12px; margin: 18px auto; width: 260px; height: 260px; display: flex; align-items: center; justify-content: center; background: #fff; }
    .qr img { width: 100%; height: 100%; object-fit: contain; }
    .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 18px; }
    .stat { background: #f1f5f9; border-radius: 12px; padding: 10px; font-size: 12px; }
    .stat strong { display: block; font-size: 18px; color: #007A33; }
    .note { margin-top: 14px; font-size: 12px; color: #475569; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h2 style="margin:0 0 6px;color:#007A33;">${SHOP_NAME}</h2>
    <p style="margin:0 0 14px;font-size:12px;color:#64748b;font-weight:700;">Free WhatsApp Bot • ${NODE_LABEL}</p>
    <span class="badge">${connectionState.replace('_', ' ')}</span>

    ${
      isConnected
        ? `<div style="margin:22px 0;padding:18px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:16px;">
             <div style="font-size:32px;">✅</div>
             <div style="font-weight:900;color:#065f46;margin-top:6px;">WhatsApp Connected!</div>
             <div style="font-family:monospace;font-size:13px;color:#047857;margin-top:4px;">+${connectedPhone || 'linked'}</div>
           </div>`
        : latestQrDataUrl
        ? `<div class="qr"><img src="${latestQrDataUrl}" alt="Scan WhatsApp QR" /></div>
           <p class="note"><strong>WhatsApp → Linked Devices → Link a Device</strong><br/>Scan this QR once for <strong>${NODE_LABEL}</strong>.</p>`
        : `<p class="note" style="margin:26px 0;">Preparing WhatsApp QR code... page refreshes automatically.</p>`
    }

    <div class="stats">
      <div class="stat"><strong>${sentTodayCount}/${MAX_DAILY_MESSAGES}</strong>Sent Today</div>
      <div class="stat"><strong>${sendQueue.length}</strong>In Queue</div>
    </div>

    ${lastError ? `<p style="margin-top:12px;font-size:11px;color:#be123c;">${lastError}</p>` : ''}
    <p class="note">Anti-ban delay: <strong>${MIN_DELAY_MS / 1000}s–${MAX_DELAY_MS / 1000}s</strong> • Auto-reply: <strong>${ENABLE_AUTO_REPLY ? 'ON' : 'OFF'}</strong><br/>Session Storage: <strong>${USE_SUPABASE_AUTH ? 'Supabase Cloud (gzip)' : 'Local auth_info/'}</strong></p>
  </div>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  if (req.method === 'GET' && (pathname === '/' || pathname === '/qr')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderQrHtml());
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    sendJson(res, 200, { ok: true, state: connectionState, node: NODE_LABEL });
    return;
  }

  if (req.method === 'GET' && pathname === '/status') {
    resetDailyCounterIfNeeded();
    const authMetrics = activeAuthController?.getMetrics ? activeAuthController.getMetrics() : undefined;
    sendJson(res, 200, {
      connected: connectionState === 'connected',
      authenticated: connectionState === 'connected',
      state: connectionState,
      node: NODE_LABEL,
      phone: connectedPhone,
      queueLength: sendQueue.length,
      sentToday: sentTodayCount,
      dailyLimit: MAX_DAILY_MESSAGES,
      delayRangeSeconds: [MIN_DELAY_MS / 1000, MAX_DELAY_MS / 1000],
      autoReply: ENABLE_AUTO_REPLY,
      storageMode: USE_SUPABASE_AUTH ? 'supabase' : 'local',
      ...(authMetrics ? { sessionSaves: authMetrics.totalSaves, sessionSizeKb: authMetrics.lastSessionSizeKb } : {}),
      error: lastError || undefined,
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/send') {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { success: false, error: 'Unauthorized: invalid BOT_API_KEY' });
      return;
    }

    try {
      const body = await readJsonBody(req);
      const to = body.to || body.phone;
      const message = body.message || body.body || body.caption || '';
      const image = body.image || body.imageBase64 || body.imageUrl || null;
      const caption = body.caption || message || '';
      const source = body.source || 'api';
      const isAsync = Boolean(body.async);
      const delayMinMs = typeof body.delayMinMs === 'number' ? body.delayMinMs : undefined;
      const delayMaxMs = typeof body.delayMaxMs === 'number' ? body.delayMaxMs : undefined;

      if (!to || (!message && !image)) {
        sendJson(res, 400, { success: false, error: 'Missing recipient (to) or message/image' });
        return;
      }

      if (isAsync) {
        if (!sock || connectionState !== 'connected') {
          sendJson(res, 503, { success: false, error: 'WhatsApp bot is not connected. Scan QR at /qr first.' });
          return;
        }
        const queued = enqueueMessageAsync({ to, message, image, caption, source, delayMinMs, delayMaxMs });
        sendJson(res, 202, queued);
        return;
      }

      const result = await enqueueMessage({ to, message, image, caption, source, delayMinMs, delayMaxMs });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, {
        success: false,
        error: err?.message || 'Failed to send message',
      });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('=====================================================');
  console.log(`  ${SHOP_NAME} — Free WhatsApp Bot (${NODE_LABEL})`);
  console.log(`  QR Dashboard : http://localhost:${PORT}/qr`);
  console.log(`  API Endpoint : POST http://localhost:${PORT}/send`);
  console.log(`  Auth Storage : ${USE_SUPABASE_AUTH ? 'Supabase Cloud (Compressed)' : 'Local auth_info/'}`);
  console.log(`  Safety Cap   : ${MAX_DAILY_MESSAGES} msgs/day, ${MIN_DELAY_MS / 1000}-${MAX_DELAY_MS / 1000}s delay`);
  console.log(`  Owner Alerts : +${OWNER_WHATSAPP_NUMBER}`);
  console.log('=====================================================');
  if (!BOT_API_KEY) {
    console.warn('[WARNING] BOT_API_KEY is empty! Set a secret key in .env before exposing publicly.');
  }
  startWhatsApp();
});

async function gracefulShutdown(signal) {
  console.log(`[${signal}] Flushing session state before exit...`);
  try {
    if (activeAuthController?.flush) {
      await activeAuthController.flush();
    }
  } catch {}
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
