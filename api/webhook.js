import { waitUntil } from '@vercel/functions';
import { cfg, same } from '../lib/config.js';
import { handleUpdate } from '../lib/panel.js';

export default function handler(req, res) {
  if (req.method !== 'POST' || !cfg.token || !same(req.headers['x-telegram-bot-api-secret-token'], cfg.webhookSecret)) {
    return res.status(401).end();
  }
  waitUntil(handleUpdate(req.body).catch((e) => console.error('update', e)));
  return res.status(200).end();
}
