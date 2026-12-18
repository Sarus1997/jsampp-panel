// ย้ายข้อมูลจากโฟลเดอร์เก่า (Documents/JSAdmin) มาไว้ในโฟลเดอร์โปรแกรม
// ใช้การ rename เท่านั้น (ไม่คัดลอก ไม่ลบ) ถ้าย้ายไม่สำเร็จจะคืนของที่ย้ายแล้วกลับที่เดิม
const fs = require('fs');
const path = require('path');

function moveDataHome(from, to) {
  const done = [];
  const move = (s, d) => { fs.renameSync(s, d); done.push([s, d]); };
  try {
    const names = fs.readdirSync(from);
    // mariadb ฯลฯ มีอยู่ทั้งสองที่ = ไม่รู้ว่าอันไหนคือของจริง ห้ามทับ
    const clash = names.find((n) => n !== 'htdocs' && fs.existsSync(path.join(to, n)));
    if (clash) return { ok: false, error: `มี "${clash}" อยู่แล้วใน ${to}` };
    for (const n of names) {
      const s = path.join(from, n), d = path.join(to, n);
      if (!fs.existsSync(d)) { move(s, d); continue; }
      // htdocs มีทั้งสองที่: รวมกัน ชื่อซ้ำให้ของเก่า (ตัวที่ใช้งานจริง) ชนะ และเก็บอีกอันเป็น .before-move
      for (const c of fs.readdirSync(s)) {
        const cs = path.join(s, c), cd = path.join(d, c);
        if (fs.existsSync(cd)) {
          const bak = `${cd}.before-move`;
          if (fs.existsSync(bak)) throw new Error(`มี ${bak} อยู่แล้ว`);
          move(cd, bak);
        }
        move(cs, cd);
      }
    }
    return { ok: true };
  } catch (e) {
    for (const [s, d] of done.reverse()) { try { fs.renameSync(d, s); } catch { } }
    return { ok: false, error: e.message };
  }
}

module.exports = { moveDataHome };
