import { cfg, net, sleep } from './config.js';

export class TgError extends Error {
  constructor(d) {
    super(d.description || 'Telegram xatosi');
    this.code = d.error_code;
    this.params = d.parameters || {};
  }
}

// Tarqatish so‘rovlari o‘zi qaytarilmaydi: kanalda ikki nusxa chiqib qolmasin
const ONCE = /^(copy|forward)/;

export async function tg(method, body = {}, tries = 5) {
  for (let i = 1; ; i++) {
    const r = await net(`https://api.telegram.org/bot${cfg.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, 30000, ONCE.test(method) ? 1 : 3);
    const j = await r.json();
    if (j.ok) return j.result;
    const wait = j.parameters?.retry_after;
    if (j.error_code === 429 && wait <= 60 && i < tries) {
      await sleep(wait * 1000 + 200);
      continue;
    }
    throw new TgError(j);
  }
}

export const say = (chat_id, text, kb, extra = {}) =>
  tg('sendMessage', {
    chat_id, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}), ...extra,
  });

export async function edit(msg, text, kb = []) {
  try {
    await tg('editMessageText', {
      chat_id: msg.chat.id, message_id: msg.message_id, text, parse_mode: 'HTML',
      link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: kb },
    });
  } catch (e) {
    if (!/not modified/.test(e.message)) throw e;
  }
}
export const btn = (text, callback_data) => ({ text, callback_data });
