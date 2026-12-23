import { cfg, net, sleep } from './config.js';
import { redis, hgetall, getJob, saveJob, lock, unlock, migrateChat, isAdmin, getChats } from './db.js';
import { tg, say, btn } from './tg.js';
import { esc } from './config.js';

const BUDGET = 230e3; // Vercel limiti 300 soniya
const HOP = 6.5 * 86400e3; // QStash bepul tarifida eng uzun kechikish 7 kun

export async function enqueue(id, at) {
  if (!cfg.qstashToken || !cfg.baseUrl) throw new Error('QStash ulanmagan');
  const when = Math.min(at, Date.now() + HOP);
  const r = await net(`${cfg.qstashUrl.replace(/\/$/, '')}/v2/publish/${cfg.baseUrl}/api/run`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.qstashToken}`,
      'Content-Type': 'application/json',
      'Upstash-Not-Before': String(Math.ceil(when / 1000)),
      'Upstash-Forward-X-Run-Key': cfg.runKey,
    },
    body: JSON.stringify({ id }),
  }, 10000);
  if (!r.ok) throw new Error(`QStash ${r.status}`);
}

// Tugmali postlar alohida, qolganlari bitta so‘rovda ketadi (albom buzilmaydi)
export function segments(job) {
  if (job.mode === 'f') return [{ ids: job.msgs.map((m) => m.id) }];
  const out = [];
  for (const m of job.msgs) {
    const last = out[out.length - 1];
    if (m.mk) out.push({ ids: [m.id], mk: m.mk });
    else if (last && !last.mk) last.ids.push(m.id);
    else out.push({ ids: [m.id] });
  }
  return out;
}

async function sendSegment(job, seg, chat_id) {
  const base = { chat_id, from_chat_id: job.uid };
  let res;
  if (job.mode === 'f') res = await tg('forwardMessages', { ...base, message_ids: seg.ids });
  else if (seg.mk) res = [await tg('copyMessage', { ...base, message_id: seg.ids[0], reply_markup: seg.mk })];
  else res = await tg('copyMessages', { ...base, message_ids: seg.ids });
  if (!res.length) throw new Error('Xabar topilmadi yoki nusxalab bo‘lmaydi');
  return res.map((x) => x.message_id);
}

async function sendTo(job, target) {
  const segs = segments(job);
  const key = `sent:${job.id}`;
  const rec = JSON.parse((await redis('HGET', key, target)) || 'null') || { chat: target, ids: [], next: 0 };
  while (rec.next < segs.length) {
    let ids;
    try {
      ids = await sendSegment(job, segs[rec.next], rec.chat);
    } catch (e) {
      const moved = e.params?.migrate_to_chat_id;
      if (!moved) throw e;
      await migrateChat(rec.chat, moved);
      rec.chat = String(moved);
      ids = await sendSegment(job, segs[rec.next], rec.chat);
    }
    rec.ids.push(...ids);
    rec.next++;
    rec.done = rec.next === segs.length;
    await redis('HSET', key, target, JSON.stringify(rec));
    await redis('EXPIRE', key, 400 * 86400);
  }
}

const reason = (e) => {
  const s = e.message || '';
  if (/kicked|not a member|chat not found/i.test(s)) return 'bot chiqarilgan';
  if (/not enough rights|need administrator|CHAT_WRITE_FORBIDDEN|have no rights/i.test(s)) return 'yozish huquqi yo‘q';
  if (e.name === 'TimeoutError' || /fetch failed/.test(s)) return 'Telegram javob bermadi';
  return s.slice(0, 120);
};

// Natija: 'ok' | 'busy' | 'skip'
export async function runJob(id) {
  if (!(await lock(id))) return 'busy';
  try {
    const job = await getJob(id);
    if (!job || !['scheduled', 'sending'].includes(job.status)) return 'skip';
    if (job.status === 'scheduled' && job.at > Date.now() + 30e3) {
      await enqueue(id, job.at);
      return 'ok';
    }
    if (!(await isAdmin(job.uid))) {
      await saveJob({ ...job, status: 'cancelled' });
      await redis('ZREM', 'sched', id);
      return 'skip';
    }
    job.status = 'sending';
    job.sentAt ||= Date.now();
    await saveJob(job);
    await redis('ZREM', 'sched', id);
    await redis('ZADD', 'hist', job.sentAt, id);

    // Eskirgan ulanishlarni tarqatishdan oldin yangilaydi
    await tg('getMe');
    await sleep(Number(process.env.WARM_MS || 1000));

    const start = Date.now();
    const known = new Set((await getChats()).map((c) => c.id));
    const sent = await hgetall(`sent:${id}`);
    const queue = job.targets.filter((t) => !(sent[t] && JSON.parse(sent[t]).done));
    await redis('DEL', `fail:${id}`);
    const worker = async () => {
      while (queue.length && Date.now() - start < BUDGET) {
        const t = queue.shift();
        try {
          if (!known.has(t)) throw new Error('ro‘yxatdan olib tashlangan');
          await sendTo(job, t);
        } catch (e) {
          console.warn('yuborilmadi', id, t, e.message);
          await redis('HSET', `fail:${id}`, t, reason(e));
        }
        await sleep(50);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);

    if (queue.length) {
      try {
        await enqueue(id, Date.now() + 5000);
        return 'ok';
      } catch {
        for (const t of queue) await redis('HSET', `fail:${id}`, t, 'vaqt yetmadi');
      }
    }
    job.status = 'done';
    await saveJob(job);
    const r = await report(job);
    await say(job.uid, r.text, r.kb).catch(() => {});
    return 'ok';
  } finally {
    await unlock(id);
  }
}

export async function report(job) {
  const [sent, fail, chats] = await Promise.all([hgetall(`sent:${job.id}`), hgetall(`fail:${job.id}`), getChats()]);
  const name = Object.fromEntries(chats.map((c) => [c.id, c.title]));
  const done = Object.values(sent).filter((v) => JSON.parse(v).done).length;
  const bad = Object.entries(fail);
  const lines = [
    job.status === 'deleted' ? '<b>Hammasidan o‘chirildi</b>' : `<b>Yuborildi: ${done} / ${job.targets.length}</b>`,
  ];
  if (bad.length) {
    lines.push('', job.status === 'deleted' ? 'O‘chmay qolganlar:' : 'Yetib bormadi:');
    for (const [id, why] of bad.slice(0, 30)) lines.push(`• ${esc(name[id] || job.names?.[id] || id)}: ${esc(why)}`);
    if (bad.length > 30) lines.push(`va yana ${bad.length - 30} ta`);
  }
  const kb = [];
  if (job.status !== 'deleted') {
    if (Object.keys(sent).length) kb.push([btn('Hammasidan o‘chirish', `hd:${job.id}`)]);
    if (done < job.targets.length) kb.push([btn('Yetmaganlarga qayta yuborish', `hr:${job.id}`)]);
  } else if (Object.keys(sent).length) kb.push([btn('Qolganini o‘chirish', `hd:${job.id}`)]);
  return { text: lines.join('\n'), kb };
}

export async function deleteJob(job) {
  await redis('DEL', `fail:${job.id}`);
  for (const [t, raw] of Object.entries(await hgetall(`sent:${job.id}`))) {
    const rec = JSON.parse(raw);
    try {
      await tg('deleteMessages', { chat_id: rec.chat, message_ids: rec.ids });
      await redis('HDEL', `sent:${job.id}`, t);
    } catch (e) {
      await redis('HSET', `fail:${job.id}`, t, reason(e));
    }
    await sleep(40);
  }
  job.status = 'deleted';
  await saveJob(job);
}
