const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

async function head(url) {
  try { return (await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(30000) })).ok; } catch { return false; }
}
async function fetchText(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (url.startsWith('https:') && r.url && !r.url.startsWith('https:')) throw Error('Insecure metadata redirect');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
// ดาวน์โหลดลงไฟล์ (เขียน .part ก่อนแล้วค่อยเปลี่ยนชื่อ) คืนค่า sha256
async function download(url, dest, onProgress, cancel) {
  const timeout = AbortSignal.timeout(20 * 60 * 1000);
  const res = await fetch(url, { redirect: 'follow', signal: cancel ? AbortSignal.any([timeout,cancel]) : timeout });
  if (url.startsWith('https:') && res.url && !res.url.startsWith('https:')) throw Error('Insecure package redirect');
  if (!res.ok || !res.body) throw new Error(`ดาวน์โหลดไม่สำเร็จ (HTTP ${res.status}): ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.part';
  const hash = crypto.createHash('sha256');
  let got = 0, lastTick = 0;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk); got += chunk.length;
      const now = Date.now();
      if (onProgress && now - lastTick > 250) { lastTick = now; onProgress(got, total); }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(tmp));
    if (total && got !== total) throw new Error(`ไฟล์ที่ได้ไม่ครบ (${got}/${total} ไบต์)`);
    fs.renameSync(tmp, dest);
  } finally { fs.rmSync(tmp, {force:true}); }
  onProgress?.(got, total || got);
  return hash.digest('hex');
}
module.exports = { head, fetchText, download };
