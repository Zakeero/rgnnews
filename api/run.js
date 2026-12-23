import { cfg, same } from '../lib/config.js';
import { runJob } from '../lib/sender.js';

// QStash belgilangan vaqtda shu manzilni chaqiradi
export default async function handler(req, res) {
  if (req.method !== 'POST' || !cfg.token || !same(req.headers['x-run-key'], cfg.runKey)) return res.status(401).end();
  try {
    const result = await runJob(String(req.body?.id || ''));
    return res.status(result === 'busy' ? 503 : 200).json({ result });
  } catch (e) {
    console.error('run', e);
    return res.status(500).end();
  }
}
