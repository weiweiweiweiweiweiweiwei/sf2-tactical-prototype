// v68x player feedback (Supabase Edge Function "sf2-feedback", project sf2-tactical; user 12-21).
// The game's 回報問題 window posts { kind, body, contact, nick, cid, sid, ctx } here. It is stored in sf2_feedback
// (read in admin/index.html) and, when the owner set it up on the dashboard's 設定 tab, mailed through Resend
// (Vault secret sf2_resend_key, address sf2_config.notify_to). No key = stored only.
// verify_jwt is off: the game calls it with the publishable key; requests are limited to the game's origins,
// and each browser (cid) to 5 reports per 10 minutes, 30 per day.
// v69c { test: true } from the dashboard sends one test mail: only for a signed-in user listed in sf2_admins (their JWT is
// checked here), only to the saved notify_to, at most one per 20 seconds; nothing is stored in sf2_feedback.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const ALLOWED = [/^https:\/\/weiweiweiweiweiweiweiwei\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, /^null$/, /^file:\/\//];
const cors = (origin: string) => ({ 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Headers': 'apikey, content-type, authorization, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' });
const KIND: Record<string, string> = { bug: '🐞 Bug', idea: '💡 建議', other: '💬 其他' };
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '') || null;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function mail(row: Record<string, unknown>) {
  const { data: cfg } = await sb.from('sf2_config').select('key,value');
  const c = Object.fromEntries((cfg || []).map((r) => [r.key, r.value]));
  if (c.notify_on === '0' || !c.notify_to) return 'off';
  const { data: key } = await sb.rpc('sf2_get_secret', { p_name: 'sf2_resend_key' });
  if (!key) return 'nokey';
  const ctx = (row.ctx || {}) as Record<string, unknown>;
  const lines = Object.entries(ctx).map(([k, v]) => `<tr><td style="color:#888;padding-right:12px">${esc(k)}</td><td>${esc(String(v))}</td></tr>`).join('');
  const html = `<div style="font-family:sans-serif;font-size:14px"><h2 style="margin:0 0 8px">${KIND[row.kind as string]} · ${esc(String(row.nick || '匿名'))}</h2>
    <p style="white-space:pre-wrap;background:#f4f4f4;padding:12px;border-radius:6px">${esc(String(row.body))}</p>
    ${row.contact ? `<p>聯絡方式：${esc(String(row.contact))}</p>` : ''}<table style="font-size:12px">${lines}</table>
    <p style="color:#888;font-size:12px">在後台網站（admin/index.html）的「回報」分頁可以標成已處理。</p></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'SF2 Tactical <onboarding@resend.dev>', to: [c.notify_to], subject: `[SF2 回報] ${KIND[row.kind as string]}：${String(row.body).slice(0, 40)}`, html }),
  });
  return r.ok ? 'sent' : `resend ${r.status}`;
}

async function testMail(req: Request) {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = jwt ? await sb.auth.getUser(jwt) : { data: { user: null } };
  if (!u?.user) return { status: 401, error: 'auth', message: '請先登入後台' };
  const { data: adm } = await sb.from('sf2_admins').select('user_id').eq('user_id', u.user.id).maybeSingle();
  if (!adm) return { status: 403, error: 'not_admin', message: '這個帳號不是管理員' };
  const { data: cfg } = await sb.from('sf2_config').select('key,value');
  const c = Object.fromEntries((cfg || []).map((r) => [r.key, r.value]));
  if (!c.notify_to) return { status: 400, error: 'no_to', message: '還沒設定收信 Email' };
  const { data: key } = await sb.rpc('sf2_get_secret', { p_name: 'sf2_resend_key' });
  if (!key) return { status: 400, error: 'nokey', message: '還沒設定 Resend 金鑰' };
  if (Date.now() - Number(c.test_at || 0) < 20e3) return { status: 429, error: 'rate', message: '剛剛才寄過，請等 20 秒' };
  await sb.from('sf2_config').upsert({ key: 'test_at', value: String(Date.now()) });
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'SF2 Tactical <onboarding@resend.dev>', to: [c.notify_to], subject: '[SF2 後台] 測試信',
      html: '<p style="font-family:sans-serif;font-size:14px">收到這封信，代表玩家回報的通知可以寄到這個信箱。</p>' }),
  });
  if (r.ok) return { status: 200, ok: true };
  const why = r.status === 401 ? 'Resend 金鑰無效' : r.status === 403 ? '收信 Email 要和 Resend 註冊的 Email 相同' : r.status === 429 ? 'Resend 今天的額度用完或寄太快' : 'Resend 拒絕寄信';
  return { status: 502, error: 'resend', message: `${why}（${r.status}）` };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin') ?? 'null', h = cors(origin);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!ALLOWED.some((r) => r.test(origin))) return json({ error: 'origin' }, 403);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.test === true) {
    try { const { status, ...o } = await testMail(req); return json(o, status); } catch (e) { return json({ error: 'test', message: String((e as Error).message || e).slice(0, 120) }, 500); }
  }
  const kind = ['bug', 'idea', 'other'].includes(b.kind as string) ? (b.kind as string) : 'other';
  const body = str(b.body, 2000), cid = str(b.cid, 64) || 'none';
  if (!body) return json({ error: 'empty', message: '請寫下想回報的內容' }, 400);
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  const { count: c10 } = await sb.from('sf2_feedback').select('id', { count: 'exact', head: true }).eq('cid', cid).gt('created_at', since(10 * 60e3));
  const { count: cDay } = await sb.from('sf2_feedback').select('id', { count: 'exact', head: true }).eq('cid', cid).gt('created_at', since(24 * 3600e3));
  if ((c10 || 0) >= 5 || (cDay || 0) >= 30) return json({ error: 'rate', message: '送出太多次了，請稍後再試' }, 429);
  const ctx = b.ctx && typeof b.ctx === 'object' ? Object.fromEntries(Object.entries(b.ctx as Record<string, unknown>).slice(0, 30).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 300)])) : null;
  const sid = typeof b.sid === 'string' && /^[0-9a-f-]{36}$/i.test(b.sid) ? b.sid : null;
  const row = { kind, body, cid, sid, nick: str(b.nick, 40), contact: str(b.contact, 120), ctx };
  const { data, error } = await sb.from('sf2_feedback').insert(row).select('id').single();
  if (error) return json({ error: 'db', message: error.message }, 500);
  let mailed = 'off';
  try { mailed = await mail(row); } catch (e) { mailed = 'error ' + String((e as Error).message || e).slice(0, 80); }
  if (mailed === 'sent') await sb.from('sf2_feedback').update({ mailed: true }).eq('id', data.id);
  return json({ ok: true, id: data.id, mailed: mailed === 'sent' });
});
