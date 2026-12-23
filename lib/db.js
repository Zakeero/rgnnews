import { cfg } from './config.js';

// Upstash Redis REST orqali ishlaydi
export async function redis(...cmd) {
  const r = await fetch(cfg.redisUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.redisToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd.map(String)),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json();
  if (j.error) throw new Error(`Redis: ${j.error}`);
  return j.result;
}

const toObj = (arr) => {
  const o = {};
  for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = arr[i + 1];
  return o;
};
export const hgetall = async (key) => toObj(await redis('HGETALL', key));

// Adminlar
export const getOwner = () => redis('GET', 'owner');
export const isAdmin = async (uid) => (await redis('HEXISTS', 'admins', uid)) === 1;

// Guruh va kanallar
export async function getChats() {
  const list = Object.values(await hgetall('chats')).map((v) => JSON.parse(v));
  return list.sort((a, b) => a.title.localeCompare(b.title));
}
export const saveChat = async (c) => {
  const row = { id: String(c.id), title: c.title || String(c.id), type: c.type, username: c.username || '' };
  return (await redis('HSET', 'chats', row.id, JSON.stringify(row))) === 1;
};
export async function dropChat(id) {
  await redis('HDEL', 'chats', id);
  for (const cid of await redis('HKEYS', 'cats')) await redis('SREM', `cat:${cid}`, id);
}
export async function migrateChat(oldId, newId) {
  const raw = await redis('HGET', 'chats', oldId);
  if (!raw) return;
  await redis('HSET', 'chats', newId, JSON.stringify({ ...JSON.parse(raw), id: String(newId), type: 'supergroup' }));
  for (const cid of await redis('HKEYS', 'cats')) {
    if (await redis('SREM', `cat:${cid}`, oldId)) await redis('SADD', `cat:${cid}`, newId);
  }
  await redis('HDEL', 'chats', oldId);
}

// Toifalar
export async function getCats() {
  const names = await hgetall('cats');
  const list = await Promise.all(
    Object.entries(names).map(async ([id, name]) => ({ id, name, chats: await redis('SMEMBERS', `cat:${id}`) })),
  );
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

// Ishlar (yuborishlar)
export const getJob = async (id) => JSON.parse((await redis('GET', `job:${id}`)) || 'null');
export const saveJob = (job) => redis('SET', `job:${job.id}`, JSON.stringify(job), 'EX', 400 * 86400);
export const lock = async (id) => (await redis('SET', `lock:${id}`, '1', 'NX', 'EX', 320)) === 'OK';
export const unlock = (id) => redis('DEL', `lock:${id}`);
