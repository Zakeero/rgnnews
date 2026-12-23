import { cfg, esc } from '../lib/config.js';
import { redis } from '../lib/db.js';
import { tg } from '../lib/tg.js';

const page = (rows, footer) => `<!DOCTYPE html><html lang="uz"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Bot sozlamasi</title>
<style>body{font:17px/1.5 system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 20px;color:#1c1c1c;background:#fff}
li{margin:10px 0}.ok{color:#18794e}.no{color:#b42318}a{color:#0b62c4}</style>
<h1>Bot sozlamasi</h1><ul>${rows.map(([ok, t]) => `<li class="${ok ? 'ok' : 'no'}">${ok ? 'Tayyor' : 'Kerak'}: ${t}</li>`).join('')}</ul><p>${footer}</p></html>`;

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const rows = [];
  let bot;
  try { bot = cfg.token && (await tg('getMe')); } catch { /* token xato */ }
  rows.push([!!bot, bot ? `token ishlayapti (@${esc(bot.username)})` : 'BOT_TOKEN qo‘shilmagan yoki xato']);
  rows.push([cfg.password.length >= 8, 'ADMIN_PAROL, kamida 8 belgi']);
  let db = false;
  try { db = !!cfg.redisUrl && (await redis('PING')) === 'PONG'; } catch { /* baza yo‘q */ }
  rows.push([db, 'Upstash Redis bazasi']);
  rows.push([!!cfg.qstashToken, 'Upstash QStash (vaqt bo‘yicha yuborish)']);

  let hook = false;
  if (bot && db && cfg.baseUrl) {
    try {
      await tg('setWebhook', {
        url: `${cfg.baseUrl}/api/webhook`,
        secret_token: cfg.webhookSecret,
        allowed_updates: ['message', 'callback_query', 'my_chat_member'],
      });
      await tg('setMyCommands', { commands: [{ command: 'panel', description: 'Admin panel' }] });
      hook = true;
    } catch (e) { console.error('setup', e); }
  }
  rows.push([hook, 'bot serverga ulangan']);
  const done = hook && cfg.password.length >= 8;
  res.status(200).send(page(rows, done
    ? `Botni oching: <a href="https://t.me/${esc(bot.username)}">@${esc(bot.username)}</a>. Birinchi marta kirsangiz, parolni yozib yuboring.`
    : 'Kerakli qatorlarni to‘ldiring, Vercel’da Redeploy qiling va sahifani yangilang.'));
}
