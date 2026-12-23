// Hamma vaqt Toshkent bo‘yicha (UTC+5)
const TZ = 5 * 3600e3;
const DAY = 86400e3;
const p2 = (n) => String(n).padStart(2, '0');
const parts = (ms) => {
  const d = new Date(ms + TZ);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), i: d.getUTCMinutes() };
};
const make = (y, m, d, h, i) => Date.UTC(y, m, d, h, i) - TZ;

export const fmt = (ms) => {
  const t = parts(ms);
  return `${p2(t.d)}.${p2(t.m + 1)}.${t.y} ${p2(t.h)}:${p2(t.i)}`;
};

export function presets(now = Date.now()) {
  const t = parts(now);
  const at = (add, h) => make(t.y, t.m, t.d + add, h, 0);
  return [
    ['h1', '1 soatdan keyin', now + 3600e3],
    ['t20', 'Bugun 20:00', at(0, 20)],
    ['n9', 'Ertaga 09:00', at(1, 9)],
    ['n20', 'Ertaga 20:00', at(1, 20)],
  ].filter((x) => x[2] > now + 60e3);
}

// "18:30", "25.12 18:30", "25.12.2026 18:30". Xato bo‘lsa null
export function parseTime(text, now = Date.now()) {
  const m = text.trim().match(/^(?:(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, D, M, Y, H, I] = m.map((x) => (x === undefined ? undefined : Number(x)));
  if (H > 23 || I > 59) return null;
  const t = parts(now);
  if (D === undefined) {
    const today = make(t.y, t.m, t.d, H, I);
    return today > now ? today : today + DAY;
  }
  let y = Y ?? t.y;
  let at = make(y, M - 1, D, H, I);
  if (Y === undefined && at < now - 180 * DAY) at = make(++y, M - 1, D, H, I);
  const c = parts(at);
  if (c.d !== D || c.m !== M - 1) return null;
  return at > now && at < now + 365 * DAY ? at : null;
}
