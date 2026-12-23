import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const env = (...names) => names.map((n) => process.env[n]).find(Boolean) || '';
const sha = (s) => createHash('sha256').update(s).digest('hex');

export const cfg = {
  get token() { return env('BOT_TOKEN').trim(); },
  get password() { return env('ADMIN_PAROL').trim(); },
  get redisUrl() { return env('KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL'); },
  get redisToken() { return env('KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN'); },
  get qstashUrl() { return env('QSTASH_URL') || 'https://qstash.upstash.io'; },
  get qstashToken() { return env('QSTASH_TOKEN'); },
  get baseUrl() {
    const host = env('VERCEL_PROJECT_PRODUCTION_URL');
    return host ? `https://${host}` : '';
  },
  get botId() { return Number(this.token.split(':')[0]); },
  get webhookSecret() { return sha(`webhook:${this.token}`); },
  get runKey() { return sha(`run:${this.token}`); },
};

export const same = (a, b) =>
  timingSafeEqual(Buffer.from(sha(String(a || ''))), Buffer.from(sha(String(b || ''))));

export const newId = () => randomBytes(5).toString('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
