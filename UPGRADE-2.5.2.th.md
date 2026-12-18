# JSampp Workspace 2.5.2 — DB Studio

## ธีมและ UX/UI
- เลือก Light, Dark หรือ System ได้โดยตรงจากแถบด้านบน ทั้งหน้า login และหน้าจัดการฐานข้อมูล
- หากชุดธีมเดิมมีเพียง Dark และเลือก Light จะแสดง macOS Light ทันที (เก็บชุดธีมเดิมไว้เมื่อกลับไป Dark)
- ปุ่มตั้งค่ารูปลักษณ์ข้างโหมดสีเลือกชุดธีม Paper (ขาวคอนทราสต์สูง), macOS, Nord ฯลฯ และแอนิเมชัน Full / Reduced / Off; จำค่าใน browser และตาม OS เมื่อเลือก System
- ลดระยะเวลา animation, ไม่ animate ทุกแถว, ลด backdrop blur และไม่มีแสงเคลื่อนที่ต่อเนื่อง, เคารพ prefers-reduced-motion, ปรับ layout หน้าจอแคบ
- SQL results แสดงทีละ 100 แถว (ไม่จำกัดข้อมูลที่ส่งออกจากผลลัพธ์ที่ได้รับ)

## Stability
- Navigation commit ข้อมูลฐานข้อมูลและตารางพร้อมกัน; ไม่รับผลลัพธ์ route ที่ล้าสมัย
- Loading/error/retry ที่เห็นได้; GET timeout 30s; POST ไม่มี timeout ที่อาจทำให้เข้าใจผิดว่าการเขียนข้อมูลไม่เกิดขึ้น
- Schema requests deduplicate; ป้องกันการเขียนทับ schema จากผลลัพธ์เก่า; Sidebar ไม่ยิงคำขอซ้ำทันทีไม่สิ้นสุดเมื่อโหลดรายการล้มเหลว
- SQL execution, import, multi-insert, edit/copy rows, batch table operations มี busy guard และจับ database/table ก่อน await
- Monitor ไม่ poll เมื่อหน้าไม่แสดงอยู่; process list ป้องกันคำขอซ้อน; sidebar search debounce; toast ซ้อนเป็นกลุ่ม
- คง hotfix Start/Stop จาก 2.5.1 และการแยก DB Studio origin เดิม

## Upgrade
สำรองข้อมูลและหยุด JSampp ให้เรียบร้อยก่อน หากใช้ source ให้แทนที่โฟลเดอร์ `admin/` ด้วยรุ่นใหม่ทั้งหมด รวมทั้ง `package.json`, `package-lock.json`, `portal/index.html` จาก ZIP (และ `main.js`, `renderer/` หากยังใช้ 2.5.0) โดยไม่แตะ htdocs, MariaDB, settings หรือ userData แล้วเปิดโปรแกรมใหม่ ลองรีเฟรช DB Studio ด้วย Ctrl+F5
หากติดตั้ง EXE/DMG ให้ build และติดตั้งรุ่นใหม่ตาม RELEASE-2.5.th.md ไม่ใช่การเขียนทับไฟล์ฐานข้อมูล

## Verification
- npm test: 34/34 (รวมการทดสอบโมดูล JavaScript ของ DB Studio และการทดสอบระบบเดิม)
- ตรวจ syntax JavaScript และ release metadata: ผ่าน
- มี optional browser smoke test: ติดตั้ง Playwright/Chromium ในเครื่องทดสอบ จากนั้น `node scripts/test-db-studio-ui.js` (ใช้ HTTP fixture, ไม่เขียน MariaDB จริง) หากใช้ Chromium ที่ติดตั้งเองให้ตั้ง CHROMIUM_PATH
- ยังไม่ได้รัน browser smoke จริง เนื่องจากไม่มี Chromium executable ที่ใช้งานได้ในสภาพแวดล้อมนี้ และยังไม่ได้วัด FPS หรือทดสอบ native Electron/installer และ DB Studio กับ MariaDB จริงในรอบนี้
