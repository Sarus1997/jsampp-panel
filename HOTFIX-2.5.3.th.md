# JSampp Workspace v2.5.3 — Next.js startup diagnostics

ภาพที่รายงาน: next-test แสดง backend exited (1) และหน้าเว็บ gateway แสดง Project unavailable. Check Portal for details. ข้อความ gateway 503 ไม่ใช่ stderr ของ Next.js จึงยังยืนยันสาเหตุของเครื่องผู้ใช้ไม่ได้

## วิธีใช้ next-test
1. เปิด MariaDB ใน Panel และเปิด Project Portal
2. เปิด Workspace Tools > Node.js Runtime Manager ตรวจ Node.js; แนะนำ Node 22 LTS ที่มีอยู่ใน Manager หรือ Node LTS ที่ตรงกับ engines ของโปรเจกต์ Next ใน lockfile (ตัวอย่างนี้ >=20.9.0)
3. เปิด Settings ของ next-test ตั้ง runtime ของ frontend และ backend ให้เป็นเวอร์ชันที่ติดตั้งจริงหรือ auto หากมี runtime ที่เข้ากัน และเปิด install dependencies ให้ทั้งสองบริการ คง frontend:3000, backend:4000 หากพอร์ตว่าง
4. หากยังไม่ตั้งฐานข้อมูล ให้สร้าง DB ด้วยปุ่ม Portal หลังเปิด MariaDB; หากตั้งไว้แล้วไม่สร้างทับ
5. กด Start/ลองใหม่ รอ Ready ก่อนกดลิงก์ localhost:8080/next-test/
6. หากผิดพลาด ให้กด ดูข้อผิดพลาด/Logs บนการ์ดและคัดลอกข้อความ (ตรวจและลบรหัสผ่าน/โทเคนใน log ก่อนส่งให้คนอื่น)

## การเปลี่ยนแปลง
- เช็ก Node ที่จะใช้จริงกับ Next และ engines รูปแบบ minimum version จาก installed package หรือ lockfile
- หาก node_modules มีอยู่แต่ Next CLI/shim ขาด จะติดตั้ง dependencies ใหม่เมื่อเปิด install และยืนยัน trust เท่านั้น (npm ci เมื่อมี lockfile)
- บันทึก phase, role, command, exit code, เก็บ output ก่อนปิด child, เพิ่ม hint ตาม error ที่ตรวจพบ, ป้องกันกด Start ซ้ำระหว่าง cleanup
- ปิดลิงก์เปิดเว็บระหว่างบริการไม่พร้อม, ปุ่ม retry, ดูข้อผิดพลาด และคัดลอก Logs ใน Portal
- Gateway ไม่เปิดเผย raw log, env หรือ stack trace บน web origin
- ไม่ลบโปรเจกต์ ไม่แก้เวอร์ชัน Next หรือฐานข้อมูลอัตโนมัติ

## อัปเกรด
สำรองและหยุดทุกบริการก่อน หากใช้ v2.5.2 source ให้แทนไฟล์ lib/projects.js, server-core.js, portal/portal.js, portal/index.html, portal/portal.css, package.json, package-lock.json จาก ZIP และเปิดโปรแกรมใหม่ ห้ามเขียนทับ htdocs, MariaDB หรือ userData
หากใช้ EXE ให้ build ตัวติดตั้งใหม่จาก source

## Verification
npm test ครอบคลุม fixture ของ Next CLI/managed npm, dependency recovery, exit log, retry, runtime incompatibility และ regression จากรุ่นเดิม ไม่ได้รัน Next.js/MariaDB จริงหรือ Windows installer จริงในรอบนี้
