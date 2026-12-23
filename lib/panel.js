import { cfg, esc, newId, sleep, same } from './config.js';
import {
  redis, hgetall, getOwner, isAdmin, getChats, saveChat, dropChat, migrateChat, getCats, getJob, saveJob, lock, unlock,
} from './db.js';
import { tg, say, edit, btn } from './tg.js';
import { fmt, presets, parseTime } from './time.js';
import { enqueue, runJob, report, deleteJob } from './sender.js';

const PAGE = 8;
const DRAFT_TTL = 2 * 86400;
const back = (to = 'm') => [btn('« Orqaga', to)];
const mark = (on, t) => (on ? `✅ ${t}` : t);
const kind = (c) => (c.type === 'channel' ? 'kanal' : 'guruh');
const setState = (uid, s) => redis('SET', `state:${uid}`, JSON.stringify(s), 'EX', 900);
const clearState = (uid) => redis('DEL', `state:${uid}`);

let botName;
const username = async () => (botName ||= (await tg('getMe')).username);

function paginate(items, page, cb) {
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const p = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  const nav = pages > 1
    ? [[btn('‹', cb((p + pages - 1) % pages)), btn(`${p + 1} / ${pages}`, 'noop'), btn('›', cb((p + 1) % pages))]]
    : [];
  return { rows: items.slice(p * PAGE, p * PAGE + PAGE), nav, p };
}

export function canPost(m, type) {
  if (type === 'channel') return m.status === 'administrator' && !!m.can_post_messages;
  return ['member', 'administrator', 'creator'].includes(m.status) || (m.status === 'restricted' && !!m.can_send_messages);
}

/* ---------- Ekranlar: har biri { text, kb } qaytaradi ---------- */

async function mainScreen(uid) {
  const [chats, sched, owner] = await Promise.all([redis('HLEN', 'chats'), redis('ZCARD', 'sched'), getOwner()]);
  return {
    text: '<b>Admin panel</b>\n\nTarqatmoqchi bo‘lgan xabarni shu yerga forward qiling. Bir nechtasini birga yuborsangiz ham bo‘ladi.',
    kb: [
      [btn(`Guruh va kanallar (${chats})`, 'c:0')],
      [btn('Toifalar', 'k')],
      [btn(`Rejalashtirilgan (${sched})`, 's'), btn('Yuborilganlar', 'h')],
      ...(owner === String(uid) ? [[btn('Adminlar', 'a')]] : []),
    ],
  };
}

async function chatsScreen(page) {
  const chats = await getChats();
  const { rows, nav } = paginate(chats, page, (p) => `c:${p}`);
  const u = await username();
  return {
    text: chats.length
      ? `<b>Guruh va kanallar: ${chats.length}</b>\n\nBatafsil ko‘rish uchun nomini bosing.`
      : '<b>Hali guruh yoki kanal yo‘q</b>\n\nBotni guruh yoki kanalga qo‘shing. U ro‘yxatga o‘zi tushadi.\n\nBot allaqachon qo‘shilgan bo‘lsa, «Eskisini ulash» tugmasini bosing. Guruh ichida <code>/ulash@' + u + '</code> deb yozsangiz ham bo‘ladi.',
    kb: [
      ...rows.map((c) => [btn(`${c.title} (${kind(c)})`, `ch:${c.id}`)]),
      ...nav,
      [
        { text: 'Guruhga qo‘shish', url: `https://t.me/${u}?startgroup=panel` },
        { text: 'Kanalga qo‘shish', url: `https://t.me/${u}?startchannel&admin=post_messages+delete_messages` },
      ],
      [btn('Eskisini ulash', 'cl')],
      back(),
    ],
  };
}

async function chatScreen(id) {
  const raw = await redis('HGET', 'chats', id);
  if (!raw) return chatsScreen(0);
  const c = JSON.parse(raw);
  const cats = (await getCats()).filter((k) => k.chats.includes(id)).map((k) => k.name);
  return {
    text: `<b>${esc(c.title)}</b>\nTuri: ${kind(c)}${c.username ? `\nManzil: @${esc(c.username)}` : ''}\nToifa: ${esc(cats.join(', ')) || 'yo‘q'}`,
    kb: [[btn('Ro‘yxatdan olib tashlash', `cr:${id}`)], back('c:0')],
  };
}

async function catsScreen() {
  const cats = await getCats();
  return {
    text: cats.length ? '<b>Toifalar</b>\n\nTarkibini o‘zgartirish uchun toifani bosing.' : '<b>Hali toifa yo‘q</b>\n\nMasalan: O‘quv markazlar, Mijozlar, Test kanallar.',
    kb: [...cats.map((k) => [btn(`${k.name} (${k.chats.length})`, `k1:${k.id}:0`)]), [btn('Yangi toifa', 'kn')], back()],
  };
}

async function catScreen(cid, page) {
  const cat = (await getCats()).find((k) => k.id === cid);
  if (!cat) return catsScreen();
  const { rows, nav, p } = paginate(await getChats(), page, (x) => `k1:${cid}:${x}`);
  return {
    text: `<b>${esc(cat.name)}</b>\nTanlangan: ${cat.chats.length}\n\nQo‘shish yoki olib tashlash uchun nomini bosing.`,
    kb: [
      ...rows.map((c) => [btn(mark(cat.chats.includes(c.id), c.title), `kt:${cid}:${p}:${c.id}`)]),
      ...nav, [btn('Toifani o‘chirish', `kd:${cid}`)], back('k'),
    ],
  };
}

async function jobsScreen(key) {
  const ids = key === 'sched' ? await redis('ZRANGE', 'sched', 0, 19) : await redis('ZREVRANGE', 'hist', 0, 9);
  const jobs = (await Promise.all(ids.map(getJob))).filter(Boolean);
  const title = key === 'sched' ? 'Rejalashtirilgan' : 'Yuborilganlar';
  return {
    text: jobs.length ? `<b>${title}</b>\n\nBatafsil ko‘rish uchun bosing.` : `<b>${title}</b>\n\nHozircha bo‘sh.`,
    kb: [
      ...jobs.map((j) => [btn(`${fmt(j.sentAt || j.at)} · ${j.preview} · ${j.targets.length} joy`, `j:${j.id}`)]),
      back(),
    ],
  };
}

async function jobScreen(id) {
  const job = await getJob(id);
  if (!job) return mainScreen();
  if (job.status === 'scheduled') {
    return {
      text: `<b>Rejalashtirilgan</b>\nVaqti: ${fmt(job.at)}\nXabar: ${esc(job.preview)}\nKo‘rinishi: ${modeName(job.mode)}\nQayerga: ${job.targets.length} ta joy`,
      kb: [[btn('Hozir yuborish', `jn:${id}`), btn('Bekor qilish', `jc:${id}`)], back('s')],
    };
  }
  if (job.status === 'cancelled') return { text: 'Bu yuborish bekor qilingan.', kb: [back('s')] };
  const r = await report(job);
  const head = `Vaqti: ${fmt(job.sentAt)}\nXabar: ${esc(job.preview)}\n${job.status === 'sending' ? 'Yuborish tugamagan\n' : ''}\n`;
  return { text: head + r.text, kb: [...r.kb, back('h')] };
}

async function adminsScreen() {
  const [admins, owner] = await Promise.all([hgetall('admins'), getOwner()]);
  return {
    text: '<b>Adminlar</b>\n\nAdminlar xabar tarqatadi. Admin qo‘shish va o‘chirish faqat sizda.',
    kb: [
      ...Object.entries(admins).map(([id, n]) => [id === owner ? btn(`${n} (ega)`, 'noop') : btn(`${n}: olib tashlash`, `ar:${id}`)]),
      [btn('Taklif havolasi olish', 'ai')], back(),
    ],
  };
}

/* ---------- Qoralama ---------- */

const modeName = (m) => (m === 'f' ? 'forward' : 'bot nomidan');

async function getDraft(id, uid) {
  const d = await hgetall(`d:${id}`);
  if (!d.uid || d.uid !== String(uid)) return null;
  return { id, uid: d.uid, msgs: JSON.parse(d.msgs), preview: d.preview, mode: d.mode, targets: await redis('SMEMBERS', `d:${id}:t`) };
}
const saveDraft = async (d) => {
  await redis('HSET', `d:${d.id}`, 'uid', d.uid, 'msgs', JSON.stringify(d.msgs), 'preview', d.preview, 'mode', d.mode || '');
  await redis('EXPIRE', `d:${d.id}`, DRAFT_TTL);
  if (d.targets?.length) {
    await redis('SADD', `d:${d.id}:t`, ...d.targets);
    await redis('EXPIRE', `d:${d.id}:t`, DRAFT_TTL);
  }
};

const modeScreen = (d) => ({
  text: `<b>Xabar qabul qilindi: ${d.msgs.length} ta</b>\n${esc(d.preview)}\n\nGuruh va kanallarda qanday ko‘rinsin?`,
  kb: [[btn('Bot nomidan, manbasiz', `dm:${d.id}:c`)], [btn('Forward ko‘rinishida', `dm:${d.id}:f`)], [btn('Bekor qilish', `db:${d.id}`)]],
});

async function targetScreen(d, page) {
  const [chats, cats] = await Promise.all([getChats(), getCats()]);
  if (!chats.length) return { text: 'Hali guruh yoki kanal yo‘q. Avval botni qo‘shing.', kb: [[btn('Guruh va kanallar', 'c:0')]] };
  const on = new Set(d.targets);
  const { rows, nav, p } = paginate(chats, page, (x) => `dt:${d.id}:${x}`);
  const catBtns = cats.filter((k) => k.chats.length)
    .map((k) => btn(mark(k.chats.every((c) => on.has(c)), `${k.name} (${k.chats.length})`), `dk:${d.id}:${p}:${k.id}`));
  const catRows = [];
  while (catBtns.length) catRows.push(catBtns.splice(0, 2));
  return {
    text: `<b>Qayerga yuboramiz?</b>\nXabar: ${esc(d.preview)}\nKo‘rinishi: ${modeName(d.mode)}\nTanlangan: ${on.size} / ${chats.length}`,
    kb: [
      ...catRows,
      ...rows.map((c) => [btn(mark(on.has(c.id), c.title), `dx:${d.id}:${p}:${c.id}`)]),
      ...nav,
      [btn('Hammasini tanlash', `da:${d.id}:${p}`), btn('Tozalash', `dn:${d.id}:${p}`)],
      ...(on.size ? [[btn(`Hozir yuborish (${on.size})`, `dg:${d.id}`), btn('Vaqtini belgilash', `dw:${d.id}`)]] : []),
      [btn('Ko‘rinishini o‘zgartirish', `dv:${d.id}`), btn('Bekor qilish', `db:${d.id}`)],
    ],
  };
}

// Qoralamani ishga aylantiradi. DEL ikki marta bosishdan himoya qiladi
async function draftToJob(d, status, at) {
  if ((await redis('DEL', `d:${d.id}`)) !== 1) return null;
  const chats = await getChats();
  const names = Object.fromEntries(chats.filter((c) => d.targets.includes(c.id)).map((c) => [c.id, c.title]));
  const job = { id: d.id, uid: d.uid, msgs: d.msgs, preview: d.preview, mode: d.mode, targets: d.targets, names, status, at };
  await saveJob(job);
  if (status === 'scheduled') {
    try {
      await enqueue(job.id, at);
    } catch (e) {
      await redis('DEL', `job:${job.id}`);
      await saveDraft(d);
      throw e;
    }
    await redis('ZADD', 'sched', at, job.id);
  }
  await redis('DEL', `d:${d.id}:t`);
  return job;
}

async function schedule(d, at) {
  if (!d.targets.length || !d.mode) return { text: 'Avval joylarni tanlang.', kb: [[btn('Joylarni tanlash', `dt:${d.id}:0`)]] };
  try {
    const job = await draftToJob(d, 'scheduled', at);
    if (!job) return null;
    return {
      text: `<b>Rejaga qo‘shildi</b>\nVaqti: ${fmt(at)}\nQayerga: ${job.targets.length} ta joy\n\nShu chatdagi asl xabarni o‘chirmang. Bot vaqti kelganda undan nusxa oladi.`,
      kb: [[btn('Bekor qilish', `jc:${job.id}`)], [btn('Rejalashtirilganlar', 's')]],
    };
  } catch (e) {
    console.error('schedule', e);
    return {
      text: `Rejaga qo‘shib bo‘lmadi: ${esc(e.message)}\nHozir yuborish ishlaydi.`,
      kb: [[btn('Orqaga', `dt:${d.id}:0`)]],
    };
  }
}

const previewOf = (m) => {
  const t = (m.text || m.caption || '').replace(/\s+/g, ' ').trim();
  if (t) return t.length > 28 ? `${[...t].slice(0, 27).join('')}…` : t;
  const types = { photo: 'Rasm', video: 'Video', animation: 'GIF', document: 'Fayl', voice: 'Ovozli xabar', audio: 'Audio', video_note: 'Dumaloq video', sticker: 'Stiker', poll: 'So‘rovnoma', location: 'Lokatsiya', contact: 'Kontakt' };
  return Object.entries(types).find(([k]) => m[k])?.[1] || 'Xabar';
};
const urlButtons = (m) => {
  const rows = (m.reply_markup?.inline_keyboard || [])
    .map((r) => r.filter((b) => b.url).map((b) => ({ text: b.text, url: b.url }))).filter((r) => r.length);
  return rows.length ? { inline_keyboard: rows } : undefined;
};

// Ketma-ket kelgan xabarlar va albomlar bitta qoralamaga yig‘iladi
async function collect(msg, uid) {
  const key = `pend:${uid}`;
  await redis('RPUSH', key, JSON.stringify({ id: msg.message_id, mk: urlButtons(msg), pv: previewOf(msg) }));
  const seq = await redis('INCR', `seq:${uid}`);
  await sleep(Number(process.env.COLLECT_MS || 1500));
  if (Number(await redis('GET', `seq:${uid}`)) !== seq) return;
  for (;;) {
    const raw = await redis('LPOP', key, 100);
    if (!raw?.length) return;
    const items = [...new Map(raw.map((x) => JSON.parse(x)).map((x) => [x.id, x])).values()].sort((a, b) => a.id - b.id);
    const pv = items.find((x) => !['Rasm', 'Video', 'Fayl'].includes(x.pv))?.pv || items[0].pv;
    const d = { id: newId(), uid: String(uid), msgs: items.map(({ id, mk }) => ({ id, mk })), preview: pv, mode: '' };
    await saveDraft(d);
    const s = modeScreen(d);
    await say(uid, s.text, s.kb);
  }
}

/* ---------- Tugmalar ---------- */

async function onCallback(q) {
  const uid = q.from.id;
  const msg = q.message;
  let toast;
  const answer = (text) => tg('answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text, show_alert: text.length > 60 } : {}) }).catch(() => {});
  if (!msg || msg.chat.type !== 'private' || !(await isAdmin(uid))) return answer('Ruxsat yo‘q');
  const [act, a, b, c] = q.data.split(':');
  const show = (s) => s && edit(msg, s.text, s.kb);
  const isOwner = async () => (await getOwner()) === String(uid);

  if (act === 'noop') return answer();

  if (act[0] === 'd') {
    const d = await getDraft(a, uid);
    if (!d) {
      await answer('Bu xabar eskirgan yoki yuborilgan');
      return;
    }
    const tk = `d:${a}:t`;
    const fresh = async (p) => show(await targetScreen(await getDraft(a, uid), p));
    const add = async (ids) => {
      if (!ids.length) return;
      await redis('SADD', tk, ...ids);
      await redis('EXPIRE', tk, DRAFT_TTL);
    };
    if (act === 'dv') await show(modeScreen(d));
    else if (act === 'dm') {
      await redis('HSET', `d:${a}`, 'mode', b === 'f' ? 'f' : 'c');
      await fresh(0);
    } else if (act === 'dt') await fresh(b);
    else if (act === 'dx') {
      if (d.targets.includes(c)) await redis('SREM', tk, c);
      else await add([c]);
      await fresh(b);
    } else if (act === 'dk') {
      const cat = (await getCats()).find((k) => k.id === c);
      if (cat?.chats.length) {
        if (cat.chats.every((x) => d.targets.includes(x))) await redis('SREM', tk, ...cat.chats);
        else await add(cat.chats);
      }
      await fresh(b);
    } else if (act === 'da') {
      await add((await getChats()).map((x) => x.id));
      await fresh(b);
    } else if (act === 'dn') {
      await redis('DEL', tk);
      await fresh(b);
    } else if (act === 'dg') {
      if (!d.targets.length || !d.mode) await fresh(0);
      else {
        await show({
          text: `<b>${d.targets.length} ta joyga hozir yuborilsinmi?</b>\nXabar: ${esc(d.preview)}\nKo‘rinishi: ${modeName(d.mode)}`,
          kb: [[btn('Ha, yuborish', `ds:${a}`), btn('Orqaga', `dt:${a}:0`)]],
        });
      }
    } else if (act === 'ds') {
      if (!d.targets.length || !d.mode) await fresh(0);
      else {
        const job = await draftToJob(d, 'sending', Date.now());
        await answer();
        if (job) {
          await show({ text: `Yuborilmoqda: ${job.targets.length} ta joy. Tugagach hisobot keladi.` });
          await runJob(job.id);
        }
        return;
      }
    } else if (act === 'dw') {
      await show({
        text: '<b>Qachon yuboramiz?</b>\nVaqt Toshkent bo‘yicha.',
        kb: [...presets().map(([k, t]) => [btn(t, `dq:${a}:${k}`)]), [btn('Boshqa vaqt', `dz:${a}`)], back(`dt:${a}:0`)],
      });
    } else if (act === 'dq') {
      const p = presets().find((x) => x[0] === b);
      if (p) await show(await schedule(d, p[2]));
      else toast = 'Bu vaqt o‘tib ketdi';
    } else if (act === 'dz') {
      await setState(uid, { type: 'time', draft: a });
      await show({ text: 'Vaqtni yozib yuboring.\n\nMasalan:\n<code>18:30</code>\n<code>25.12 18:30</code>', kb: [back(`dw:${a}`)] });
    } else if (act === 'db') {
      await redis('DEL', `d:${a}`, tk);
      await show({ text: 'Bekor qilindi.', kb: [[btn('Admin panel', 'm')]] });
    }
    return answer(toast);
  }

  switch (act) {
    case 'm': await clearState(uid); await show(await mainScreen(uid)); break;
    case 'c': await show(await chatsScreen(a)); break;
    case 'ch': await show(await chatScreen(a)); break;
    case 'cr':
      await show({ text: 'Ro‘yxatdan olib tashlansinmi? Bot guruh yoki kanalda qoladi, lekin xabar yubormaydi.', kb: [[btn('Ha', `cx:${a}`), btn('Yo‘q', `ch:${a}`)]] });
      break;
    case 'cx': await dropChat(a); await show(await chatsScreen(0)); break;
    case 'cl': await askChat(uid); break;
    case 'k': await clearState(uid); await show(await catsScreen()); break;
    case 'kn': await setState(uid, { type: 'cat' }); await show({ text: 'Toifa nomini yozib yuboring.', kb: [back('k')] }); break;
    case 'k1': await show(await catScreen(a, b)); break;
    case 'kt':
      if (!(await redis('SREM', `cat:${a}`, c)) && (await redis('HEXISTS', 'cats', a))) await redis('SADD', `cat:${a}`, c);
      await show(await catScreen(a, b));
      break;
    case 'kd': await show({ text: 'Toifa o‘chirilsinmi? Guruh va kanallar ro‘yxatda qoladi.', kb: [[btn('Ha', `ky:${a}`), btn('Yo‘q', `k1:${a}:0`)]] }); break;
    case 'ky': await redis('HDEL', 'cats', a); await redis('DEL', `cat:${a}`); await show(await catsScreen()); break;
    case 's': await show(await jobsScreen('sched')); break;
    case 'h': await show(await jobsScreen('hist')); break;
    case 'j': await show(await jobScreen(a)); break;
    case 'jc': case 'jn': {
      if (!(await lock(a))) { toast = 'Hozir yuborilmoqda'; break; }
      const job = await getJob(a);
      const ok = job?.status === 'scheduled';
      if (ok) {
        job.status = act === 'jc' ? 'cancelled' : 'sending';
        await saveJob(job);
        await redis('ZREM', 'sched', a);
      }
      await unlock(a);
      if (!ok) { toast = 'Bu yuborish endi rejada emas'; break; }
      await answer();
      await show({ text: act === 'jc' ? 'Yuborish bekor qilindi.' : 'Yuborilmoqda. Tugagach hisobot keladi.', kb: [back('s')] });
      if (act === 'jn') await runJob(a);
      return;
    }
    case 'hr': {
      if (!(await lock(a))) { toast = 'Hozir yuborilmoqda'; break; }
      const job = await getJob(a);
      const ok = ['done', 'sending'].includes(job?.status);
      if (ok) await saveJob({ ...job, status: 'sending' });
      await unlock(a);
      if (!ok) { toast = 'Qayta yuborib bo‘lmaydi'; break; }
      await answer('Qayta yuborilmoqda');
      await runJob(a);
      return;
    }
    case 'hd': {
      const job = await getJob(a);
      if (!job) break;
      if (Date.now() - job.sentAt > 48 * 3600e3) { toast = 'Telegram faqat 48 soat ichida yuborilgan xabarni o‘chirishga ruxsat beradi.'; break; }
      await show({ text: '<b>Xabar hamma joydan o‘chirilsinmi?</b>\nUni qaytarib bo‘lmaydi.', kb: [[btn('Ha, o‘chirish', `hx:${a}`), btn('Yo‘q', `j:${a}`)]] });
      break;
    }
    case 'hx': {
      if (!(await lock(a))) { toast = 'Hozir band, birozdan keyin bosing'; break; }
      try {
        const job = await getJob(a);
        if (!['done', 'sending', 'deleted'].includes(job?.status)) break;
        await answer('O‘chirilmoqda');
        await deleteJob(job);
        await show(await jobScreen(a));
      } finally { await unlock(a); }
      return;
    }
    case 'a': if (await isOwner()) await show(await adminsScreen()); break;
    case 'ai':
      if (await isOwner()) {
        const code = newId() + newId();
        await redis('SET', `inv:${code}`, '1', 'EX', 86400);
        await show({ text: `Bu havolani yangi adminga yuboring. U bir marta va 24 soat ishlaydi.\n\nhttps://t.me/${await username()}?start=inv_${code}`, kb: [back('a')] });
      }
      break;
    case 'ar':
      if (await isOwner() && a !== String(uid)) { await redis('HDEL', 'admins', a); await show(await adminsScreen()); }
      break;
    case 'wy': case 'wn': {
      const raw = await redis('GETDEL', `wait:${a}`);
      if (!raw) { toast = 'So‘rov eskirgan'; break; }
      const chat = JSON.parse(raw);
      if (act === 'wy') { await saveChat(chat); await show({ text: `Ro‘yxatga qo‘shildi: <b>${esc(chat.title)}</b>` }); } else {
        await tg('leaveChat', { chat_id: a }).catch(() => {});
        await show({ text: `Bot chiqib ketdi: <b>${esc(chat.title)}</b>` });
      }
      break;
    }
  }
  return answer(toast);
}

/* ---------- Guruh va kanalni ulash ---------- */

function askChat(uid) {
  const no = { is_anonymous: false, can_manage_chat: false, can_delete_messages: false, can_manage_video_chats: false, can_restrict_members: false, can_promote_members: false, can_change_info: false, can_invite_users: false, can_post_stories: false, can_edit_stories: false, can_delete_stories: false };
  const rights = { ...no, can_manage_chat: true, can_post_messages: true, can_delete_messages: true };
  return tg('sendMessage', {
    chat_id: uid,
    text: 'Pastdagi tugmani bosib, bot turgan guruh yoki kanalni tanlang.',
    reply_markup: {
      resize_keyboard: true,
      one_time_keyboard: true,
      keyboard: [[
        { text: 'Guruhni tanlash', request_chat: { request_id: 1, chat_is_channel: false, bot_is_member: true } },
        { text: 'Kanalni tanlash', request_chat: { request_id: 2, chat_is_channel: true, user_administrator_rights: { ...rights, can_promote_members: true }, bot_administrator_rights: rights } },
      ]],
    },
  });
}

async function onChatShared(uid, id) {
  let text;
  try {
    const chat = await tg('getChat', { chat_id: id });
    const me = await tg('getChatMember', { chat_id: id, user_id: cfg.botId });
    if (canPost(me, chat.type)) {
      await saveChat(chat);
      text = `Ro‘yxatga qo‘shildi: <b>${esc(chat.title)}</b>`;
    } else text = `<b>${esc(chat.title)}</b>: botga xabar yozish huquqini bering, keyin qayta tanlang.`;
  } catch {
    text = 'Bot bu joyda topilmadi. Avval uni qo‘shing.';
  }
  await say(uid, text, null, { reply_markup: { remove_keyboard: true } });
  const s = await chatsScreen(0);
  await say(uid, s.text, s.kb);
}

async function onMembership(u) {
  const { chat, from, new_chat_member: m } = u;
  if (chat.type === 'private') return;
  console.log('azolik', chat.type, chat.id, m.status);
  const id = String(chat.id);
  const known = await redis('HEXISTS', 'chats', id);
  const byAdmin = await isAdmin(from.id);
  const owner = await getOwner();
  const title = `<b>${esc(chat.title)}</b>`;
  if (canPost(m, chat.type)) {
    if (known || byAdmin) {
      const fresh = await saveChat(chat);
      if (fresh) await say(from.id, `Ro‘yxatga qo‘shildi: ${title}`).catch(() => {});
    } else {
      const first = await redis('SET', `wait:${id}`, JSON.stringify({ id, title: chat.title, type: chat.type, username: chat.username }), 'NX', 'EX', 30 * 86400);
      if (!owner) await redis('SADD', 'early', id);
      if (first && owner) await say(owner, `Botni begona odam qo‘shdi: ${title}\nKim: ${esc(from.first_name)}${from.username ? ` (@${esc(from.username)})` : ''}`, [[btn('Ro‘yxatga qo‘shish', `wy:${id}`), btn('Chiqib ketish', `wn:${id}`)]]);
    }
    return;
  }
  await redis('DEL', `wait:${id}`);
  if (known) {
    await dropChat(id);
    if (owner) await say(owner, `Bot endi bu joyga yoza olmaydi, ro‘yxatdan chiqdi: ${title}`);
  } else if (byAdmin && !['left', 'kicked'].includes(m.status)) {
    await say(from.id, `${title}: botga xabar joylash huquqini bering. Shundan keyin u ro‘yxatga tushadi.`).catch(() => {});
  }
}

/* ---------- Kirish ---------- */

async function onStranger(msg) {
  const uid = msg.from.id;
  const text = (msg.text || '').trim();
  const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ').slice(0, 40) || String(uid);
  const inv = text.match(/^\/start inv_(\w+)$/);
  if (inv && (await redis('GETDEL', `inv:${inv[1]}`))) {
    await redis('HSET', 'admins', uid, name);
    await say(await getOwner(), `Yangi admin: <b>${esc(name)}</b>`).catch(() => {});
    const s = await mainScreen(uid);
    return say(uid, s.text, s.kb);
  }
  if (await getOwner()) return say(uid, 'Bu yopiq bot.');
  if (!text || text.startsWith('/')) return say(uid, 'Bot egasi hali belgilanmagan. Parolni yozib yuboring.');
  for (const [key, max] of [[`try:${uid}`, 5], ['try:all', 30]]) {
    const n = await redis('INCR', key);
    if (n === 1) await redis('EXPIRE', key, 3600);
    if (n > max) return say(uid, 'Urinishlar ko‘payib ketdi. Bir soatdan keyin qayta yozing.');
  }
  if (!cfg.password || !same(text, cfg.password)) return say(uid, 'Parol noto‘g‘ri.');
  if ((await redis('SET', 'owner', uid, 'NX')) !== 'OK') return say(uid, 'Bu yopiq bot.');
  await redis('HSET', 'admins', uid, name);
  await tg('deleteMessage', { chat_id: uid, message_id: msg.message_id }).catch(() => {});
  // Ega belgilanmasdan oldin qo‘shilgan joylar
  for (const id of await redis('SMEMBERS', 'early')) {
    const raw = await redis('GET', `wait:${id}`);
    if (raw) await say(uid, `Bot bu joyga oldinroq qo‘shilgan: <b>${esc(JSON.parse(raw).title)}</b>`, [[btn('Ro‘yxatga qo‘shish', `wy:${id}`), btn('Chiqib ketish', `wn:${id}`)]]);
  }
  await redis('DEL', 'early');
  const s = await mainScreen(uid);
  return say(uid, `Siz bot egasi bo‘ldingiz. Parol endi ishlamaydi.\n\n${s.text}`, s.kb);
}

async function onPrivate(msg) {
  const uid = msg.from.id;
  if (!(await isAdmin(uid))) return onStranger(msg);
  if (msg.chat_shared) return onChatShared(uid, msg.chat_shared.chat_id);
  const text = msg.text || '';
  if (!msg.forward_origin && /^\/(start|panel)\b/.test(text)) {
    await clearState(uid);
    const s = await mainScreen(uid);
    return say(uid, s.text, s.kb);
  }
  const state = JSON.parse((await redis('GET', `state:${uid}`)) || 'null');
  if (state && !msg.forward_origin && text) {
    if (state.type === 'cat') {
      const id = newId();
      await redis('HSET', 'cats', id, text.trim().slice(0, 30));
      await clearState(uid);
      const s = await catScreen(id, 0);
      return say(uid, s.text, s.kb);
    }
    if (state.type === 'time') {
      const at = parseTime(text);
      if (!at) return say(uid, 'Vaqt tushunarsiz yoki o‘tib ketgan. Masalan: <code>25.12 18:30</code>');
      await clearState(uid);
      const d = await getDraft(state.draft, uid);
      const s = d && (await schedule(d, at));
      return say(uid, s ? s.text : 'Bu xabar eskirgan. Qayta forward qiling.', s?.kb);
    }
  }
  if (state) await clearState(uid);
  // Xizmat xabarlari (masalan, pin) tarqatilmaydi
  if (msg.pinned_message || msg.users_shared || msg.message_auto_delete_timer_changed) return;
  return collect(msg, uid);
}

// Guruh ichida /ulash: bot oldindan turgan guruhni ro‘yxatga qo‘shadi
async function onGroupCommand(msg) {
  const { chat, from } = msg;
  if (from?.username === 'GroupAnonymousBot') return say(chat.id, 'Anonim admin rejimini o‘chirib, /ulash ni qayta yozing.');
  if (!from || !(await isAdmin(from.id))) return;
  await saveChat(chat);
  await redis('DEL', `wait:${chat.id}`);
  await say(chat.id, 'Guruh ulandi.');
  await say(from.id, `Ro‘yxatga qo‘shildi: <b>${esc(chat.title)}</b>`).catch(() => {});
}

export async function handleUpdate(u) {
  if ((await redis('SET', `upd:${u.update_id}`, '1', 'NX', 'EX', 86400)) !== 'OK') return;
  if (u.callback_query) return onCallback(u.callback_query);
  if (u.my_chat_member) return onMembership(u.my_chat_member);
  const msg = u.message;
  if (!msg) return;
  if (msg.migrate_to_chat_id) return migrateChat(String(msg.chat.id), String(msg.migrate_to_chat_id));
  if (msg.chat.type === 'private') return msg.from && onPrivate(msg);
  if (/^\/ulash(@\w+)?$/.test((msg.text || '').trim())) return onGroupCommand(msg);
}
