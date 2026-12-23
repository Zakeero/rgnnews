import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  BOT_TOKEN: '999:abc', ADMIN_PAROL: 'juda-maxfiy', KV_REST_API_URL: 'http://redis', KV_REST_API_TOKEN: 'x',
  QSTASH_TOKEN: 'q', VERCEL_PROJECT_PRODUCTION_URL: 'bot.test', COLLECT_MS: '40', WARM_MS: '1',
});

/* Soxta Redis */
const S = new Map();
const H = (k) => S.get(k) ?? (S.set(k, new Map()), S.get(k));
const cmds = {
  GET: (k) => S.get(k) ?? null, PING: () => 'PONG',
  SET: (k, v, ...o) => { if (o.includes('NX') && S.has(k)) return null; S.set(k, v); return 'OK'; },
  GETDEL: (k) => { const v = S.get(k) ?? null; S.delete(k); return v; },
  DEL: (...ks) => ks.filter((k) => S.delete(k)).length,
  INCR: (k) => { const n = Number(S.get(k) || 0) + 1; S.set(k, String(n)); return n; },
  EXPIRE: () => 1,
  HSET: (k, ...a) => { let n = 0; for (let i = 0; i < a.length; i += 2) { if (!H(k).has(a[i])) n++; H(k).set(a[i], a[i + 1]); } return n; },
  HGET: (k, f) => S.get(k)?.get(f) ?? null, HEXISTS: (k, f) => (S.get(k)?.has(f) ? 1 : 0),
  HDEL: (k, f) => (S.get(k)?.delete(f) ? 1 : 0), HGETALL: (k) => [...(S.get(k) || [])].flat(),
  HKEYS: (k) => [...(S.get(k)?.keys() || [])], HLEN: (k) => S.get(k)?.size || 0,
  SADD: (k, ...v) => v.filter((x) => !H(k).has(x) && H(k).set(x, 1)).length,
  SREM: (k, ...v) => v.filter((x) => S.get(k)?.delete(x)).length, SMEMBERS: (k) => [...(S.get(k)?.keys() || [])],
  RPUSH: (k, v) => { S.set(k, [...(S.get(k) || []), v]); return 1; },
  LPOP: (k, n) => { const a = S.get(k); S.delete(k); return a ? a.slice(0, n) : null; },
  ZADD: (k, s, m) => { H(k).set(m, Number(s)); return 1; }, ZREM: (k, m) => (S.get(k)?.delete(m) ? 1 : 0),
  ZCARD: (k) => S.get(k)?.size || 0,
  ZRANGE: (k) => [...(S.get(k) || [])].sort((a, b) => a[1] - b[1]).map((x) => x[0]),
  ZREVRANGE: (k) => [...(S.get(k) || [])].sort((a, b) => b[1] - a[1]).map((x) => x[0]),
};

/* Soxta Telegram va QStash */
let calls = []; let mid = 1000; let fail = {}; const queued = []; let resets = 0;
globalThis.fetch = async (url, o) => {
  if (resets-- > 0) throw new TypeError('fetch failed');
  const json = (x, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => x });
  if (url === 'http://redis') {
    const [c, ...a] = JSON.parse(o.body);
    assert.ok(cmds[c], `redis ${c}`);
    assert.ok(!a.includes('undefined'), `undefined: ${o.body}`);
    return json({ result: cmds[c](...a) });
  }
  if (url.startsWith('https://qstash')) { queued.push({ url, h: o.headers, body: JSON.parse(o.body) }); return json({}); }
  const method = url.split('/').pop(); const b = JSON.parse(o.body);
  for (const r of b.reply_markup?.inline_keyboard || []) for (const x of r) if (x.callback_data) assert.ok(Buffer.byteLength(x.callback_data) <= 64, x.callback_data);
  calls.push({ method, ...b });
  const f = fail[b.chat_id];
  if (f && /copy|forward/.test(method)) { const e = f(); if (e) return json({ ok: false, ...e }); }
  const ids = () => b.message_ids.map(() => ({ message_id: ++mid }));
  const R = {
    getMe: () => ({ username: 'my_bot' }), copyMessages: ids, forwardMessages: ids,
    getChat: () => ({ id: b.chat_id, title: 'Eski kanal', type: 'channel' }),
    getChatMember: () => ({ status: 'administrator', can_post_messages: true }),
  };
  return json({ ok: true, result: R[method] ? R[method]() : { message_id: ++mid } });
};

const { handleUpdate, canPost } = await import('../lib/panel.js');
const { runJob } = await import('../lib/sender.js');
const { parseTime, fmt } = await import('../lib/time.js');
const webhook = (await import('../api/webhook.js')).default;
const run = (await import('../api/run.js')).default;
const setup = (await import('../api/setup.js')).default;

let upd = 0; let m = 0;
const from = (id) => ({ id, first_name: `U${id}` });
const msg = (uid, x) => handleUpdate({ update_id: ++upd, message: { message_id: ++m, chat: { id: uid, type: 'private' }, from: from(uid), ...x } });
const tap = (uid, data) => handleUpdate({ update_id: ++upd, callback_query: { id: 'q', from: from(uid), data, message: { message_id: 5, chat: { id: uid, type: 'private' } } } });
const join = (uid, id, title, st = { status: 'administrator', can_post_messages: true }, type = 'channel') =>
  handleUpdate({ update_id: ++upd, my_chat_member: { chat: { id, title, type }, from: from(uid), new_chat_member: st } });
const fwd = { forward_origin: { type: 'channel' } };
const last = (method) => calls.filter((c) => c.method === method).at(-1);
const draft = () => JSON.stringify(last('sendMessage').reply_markup).match(/dm:(\w+):c/)[1];
const of = (method) => calls.filter((c) => c.method === method);

test('parol bilan egalik, keyin yopiladi', async () => {
  await join(1, -100, 'Erta guruh', { status: 'member' }, 'group');
  await msg(1, { text: 'xato' }); assert.match(last('sendMessage').text, /noto‘g‘ri/);
  await msg(1, { text: 'juda-maxfiy' }); assert.equal(S.get('owner'), '1');
  assert.ok(of('sendMessage').some((c) => /Erta guruh/.test(c.text)));
  await tap(1, 'wy:-100'); assert.ok(S.get('chats').has('-100')); await tap(1, 'cx:-100');
  assert.ok(of('deleteMessage').length);
  await msg(2, { text: 'juda-maxfiy' }); assert.match(last('sendMessage').text, /yopiq bot/);
  assert.equal(S.get('admins').has('2'), false);
});

test('guruh va kanallar ro‘yxatga tushadi', async () => {
  await join(1, -101, 'Kanal A'); await join(1, -102, 'Kanal <B>');
  await join(1, -103, 'Guruh C', { status: 'member' }, 'supergroup');
  assert.equal(S.get('chats').size, 3);
  await join(1, -104, 'Huquqsiz', { status: 'administrator', can_post_messages: false });
  assert.equal(S.get('chats').size, 3);
  await join(7, -105, 'Begona', { status: 'member' }, 'group');
  assert.equal(S.get('chats').size, 3); assert.match(last('sendMessage').text, /begona/);
  await tap(1, 'wn:-105'); assert.ok(of('leaveChat').length);
  assert.equal(canPost({ status: 'restricted', can_send_messages: false }, 'group'), false);
});

test('eski kanalni ulash', async () => {
  await tap(1, 'cl'); await msg(1, { chat_shared: { request_id: 2, chat_id: -106 } });
  assert.ok(S.get('chats').has('-106')); await tap(1, 'cx:-106'); assert.ok(!S.get('chats').has('-106'));
});

test('albom bitta qoralama, bot nomidan yuborish, ikki bosish himoyasi', async () => {
  calls = [];
  await Promise.all([msg(1, { ...fwd, photo: [], caption: 'Aksiya' }), msg(1, { ...fwd, photo: [] }), msg(1, { ...fwd, photo: [] })]);
  assert.equal(of('sendMessage').length, 1); assert.match(last('sendMessage').text, /3 ta/);
  const d = draft();
  await tap(1, `dm:${d}:c`); await tap(1, `ds:${d}`); assert.equal(of('copyMessages').length, 0);
  await tap(1, `da:${d}:0`); await tap(1, `dg:${d}`);
  await Promise.all([tap(1, `ds:${d}`), tap(1, `ds:${d}`)]);
  assert.equal(of('copyMessages').length, 3);
  const ids = last('copyMessages').message_ids; assert.equal(ids.length, 3); assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.match(last('sendMessage').text, /3 \/ 3/);
  await tap(1, `hd:${d}`); await tap(1, `hx:${d}`);
  assert.equal(of('deleteMessages').length, 3); assert.match(last('editMessageText').text, /o‘chirildi/);
  await tap(1, `hr:${d}`); assert.equal(of('copyMessages').length, 3);
});

test('guruhda /ulash va ulanish uzilishi', async () => {
  const cmd = (uid) => handleUpdate({ update_id: ++upd, message: { message_id: ++m, chat: { id: -107, type: 'supergroup', title: 'Eski guruh' }, from: from(uid), text: '/ulash@my_bot' } });
  await cmd(9); assert.ok(!S.get('chats').has('-107'));
  resets = 2; await cmd(1); assert.ok(S.get('chats').has('-107')); await tap(1, 'cx:-107');
});

test('toifa, tugmali post, xato va qayta yuborish', async () => {
  await tap(1, 'kn'); await msg(1, { text: 'Mijozlar' });
  const cid = [...S.get('cats').keys()][0];
  await tap(1, `kt:${cid}:0:-101`); await tap(1, `kt:${cid}:0:-103`);
  calls = [];
  await msg(1, { ...fwd, text: 'Post', reply_markup: { inline_keyboard: [[{ text: 'Sayt', url: 'https://a.uz' }, { text: 'x', callback_data: 'x' }]] } });
  const d = draft(); await tap(1, `dm:${d}:c`); await tap(1, `dk:${d}:0:${cid}`);
  assert.match(last('editMessageText').text, /2 \/ 3/);
  let n = 0;
  fail = { '-101': () => ({ error_code: 403, description: 'bot was kicked' }), '-103': () => (n++ ? null : { error_code: 429, parameters: { retry_after: 0 } }) };
  await tap(1, `ds:${d}`);
  assert.deepEqual(last('copyMessage').reply_markup, { inline_keyboard: [[{ text: 'Sayt', url: 'https://a.uz' }]] });
  assert.match(last('sendMessage').text, /1 \/ 2[\s\S]*Kanal A: bot chiqarilgan/);
  fail = {}; calls = []; await tap(1, `hr:${d}`);
  assert.deepEqual(of('copyMessage').map((c) => c.chat_id), ['-101']);
  assert.match(last('sendMessage').text, /2 \/ 2/);
});

test('guruh supergroup bo‘lganda', async () => {
  await msg(1, { ...fwd, text: 'Mig' }); const d = draft();
  await tap(1, `dm:${d}:f`); await tap(1, `dx:${d}:0:-103`);
  fail = { '-103': () => ({ error_code: 400, description: 'upgraded', parameters: { migrate_to_chat_id: -1003 } }) };
  await tap(1, `ds:${d}`); fail = {};
  assert.equal(last('forwardMessages').chat_id, '-1003'); assert.ok(S.get('chats').has('-1003') && !S.get('chats').has('-103'));
  calls = []; await tap(1, `hx:${d}`); assert.equal(last('deleteMessages').chat_id, '-1003');
});

const plan = async () => {
  await msg(1, { ...fwd, text: 'Reja' }); const d = draft();
  await tap(1, `dm:${d}:c`); await tap(1, `da:${d}:0`); await tap(1, `dq:${d}:h1`); return d;
};
test('rejalashtirish, bekor qilish, vaqti kelganda bir marta yuborish', async () => {
  let d = await plan(); assert.equal(queued.at(-1).body.id, d); assert.equal(queued.at(-1).url, 'https://qstash.upstash.io/v2/publish/https://bot.test/api/run');
  await tap(1, `jc:${d}`); calls = []; assert.equal(await runJob(d), 'skip'); assert.equal(of('copyMessages').length, 0);
  d = await plan(); calls = [];
  await runJob(d); assert.equal(of('copyMessages').length, 0);
  const j = JSON.parse(S.get(`job:${d}`)); S.set(`job:${d}`, JSON.stringify({ ...j, at: Date.now() - 1 }));
  await Promise.all([runJob(d), runJob(d)]); await runJob(d);
  assert.equal(of('copyMessages').length, 3); assert.equal(S.get('sched').size, 0);
  await msg(1, { ...fwd, text: 'Qo‘lda' }); d = draft(); await tap(1, `dm:${d}:c`); await tap(1, `da:${d}:0`); await tap(1, `dz:${d}`);
  await msg(1, { text: '99:99' }); assert.match(last('sendMessage').text, /tushunarsiz/);
  await msg(1, { text: '23:59' }); assert.match(last('sendMessage').text, /Rejaga/);
});

test('adminlar: taklif bir martalik, begona tugma bosa olmaydi', async () => {
  await tap(1, 'ai'); const code = last('editMessageText').text.match(/inv_\w+/)[0];
  await msg(3, { text: `/start ${code}` }); assert.ok(S.get('admins').has('3'));
  await msg(4, { text: `/start ${code}` }); assert.ok(!S.get('admins').has('4'));
  await tap(3, 'ar:1'); assert.ok(S.get('admins').has('1'));
  await tap(1, 'ar:3'); assert.ok(!S.get('admins').has('3'));
  const n = S.get('chats').size; await tap(4, 'cx:-101'); assert.equal(S.get('chats').size, n);
});

test('barcha ekranlar ochiladi', async () => {
  for (let i = 0; i < 20; i++) await join(1, -200 - i, `Kanal ${i}`);
  const cid = [...S.get('cats').keys()][0]; const j = [...S.get('hist').keys()][0];
  for (const s of ['m', 'c:2', 'ch:-101', 'cr:-101', 'k', `k1:${cid}:1`, `kd:${cid}`, 's', 'h', `j:${j}`, 'a', 'noop']) await tap(1, s);
  assert.equal(calls.filter((c) => c.text && /undefined|NaN|null/.test(c.text)).length, 0);
  await join(1, -101, 'Kanal A', { status: 'left' }); assert.ok(!S.get('chats').has('-101'));
});

test('vaqt Toshkent bo‘yicha', () => {
  const now = Date.UTC(2026, 11, 23, 9, 17);
  assert.equal(fmt(parseTime('18:30', now)), '23.12.2026 18:30'); assert.equal(fmt(parseTime('10:00', now)), '24.12.2026 10:00');
  assert.equal(fmt(parseTime('05.01 09:00', now)), '05.01.2027 09:00');
  for (const x of ['31.02 10:00', '22.12 10:00', '25:00', 'ertaga']) assert.equal(parseTime(x, now), null);
});

test('yopiq manzillar va sozlama sahifasi', async () => {
  const res = () => { const r = { setHeader() {}, status(c) { r.code = c; return r; }, end() { return r; }, send(b) { r.body = b; return r; }, json() { return r; } }; return r; };
  for (const h of [webhook, run]) { const r = res(); await h({ method: 'POST', headers: {}, body: {} }, r); assert.equal(r.code, 401); }
  const r = res(); await setup({}, r); assert.ok(!r.body.includes('Kerak:')); assert.ok(!r.body.includes('999:abc') && !r.body.includes('juda-maxfiy'));
  assert.equal(last('setWebhook').url, 'https://bot.test/api/webhook');
});
