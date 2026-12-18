import { db } from '../../../lib/db';

export const dynamic = 'force-dynamic';
const fail = (e) => { console.error(e.message); return Response.json({ error: 'Database unavailable; check project Logs and DB settings' }, { status: 500 }); };

export async function GET() {
  try {
    const [rows] = await (await db()).query('SELECT id, title FROM todos ORDER BY id DESC LIMIT 50');
    return Response.json(rows);
  } catch (e) { return fail(e); }
}

export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  const title = String(body?.title ?? '').trim().slice(0, 200);
  if (!title) return Response.json({ error: 'กรุณาใส่ข้อความ' }, { status: 400 });
  try {
    await (await db()).query('INSERT INTO todos (title) VALUES (?)', [title]);
    return Response.json({ ok: true }, { status: 201 });
  } catch (e) { return fail(e); }
}
