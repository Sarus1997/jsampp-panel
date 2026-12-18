# JSampp Workspace 2.3.0 — คู่มือทดลองใช้งาน

## ก่อนอัปเกรด
นี่คือ Source ZIP ไม่ใช่ตัวติดตั้งที่ build แล้ว สำรอง `htdocs`, `mariadb`, `admin-auth.json` และ settings ใน Electron userData ของโปรแกรมเดิมก่อนปิดโปรแกรมเดิม ห้ามเขียนทับฐานข้อมูลเดิมด้วยไฟล์ใหม่ ZIP นี้ไม่รวมข้อมูล MariaDB หรือรหัสผ่านของผู้ใช้เดิม หากจะใช้ข้อมูลเดิม ให้คัดลอกข้อมูลที่สำรองไว้กลับเฉพาะหลังจากตรวจสอบตำแหน่ง dataRoot, เวอร์ชัน MariaDB และ settings เดิมแล้ว หรือใช้ Change folder เลือก htdocs เดิม โปรแกรมไม่ได้ย้ายฐานข้อมูลให้จาก ZIP นี้โดยอัตโนมัติ

## เริ่มใช้งาน
1. ติดตั้ง Node.js ที่เข้ากันได้กับ dependencies ของโปรเจกต์ (แนะนำ Node.js 22 LTS หรือใหม่กว่าที่รองรับ) และ npm ให้เรียกจาก PATH ได้
2. แตก ZIP แล้วเปิด `Start-JSampp.bat` บน Windows หรือ `npm install` และ `npm start` ในโฟลเดอร์ jsampp-panel; macOS/Linux ใช้ launcher เดิมหรือคำสั่ง npm
3. เปิด Project Portal จาก Control Panel ระบบจะเริ่มเว็บและ Control Server ให้ หากยังไม่ได้เริ่ม
4. วางโปรเจกต์ใน `htdocs/ชื่อโปรเจกต์` แล้วกดรีเฟรชใน Portal (ตัวตรวจจับสแกนโฟลเดอร์ชั้นแรก)
5. Static ที่มี index.html พร้อมเปิดทันที; Node project กด Start และยืนยันความเชื่อถือเพียงครั้งเดียวต่อการเริ่มโปรเจกต์ ระบบติดตั้ง dependencies เมื่อไม่มี node_modules แล้วรัน backend ก่อน frontend หากมีทั้งสองส่วน ไม่ต้องเปิด terminal แยก
6. กด URL เพื่อเปิดเว็บไซต์ กด Stop เพื่อปิด subprocess ทั้งชุด กด Logs เพื่อดู stdout/stderr และกด Settings/ตั้งค่าเมื่อโปรเจกต์หยุดแล้ว
7. MariaDB ต้องเริ่มจาก Control Panel เองหากโปรเจกต์ต้องใช้ DB ตั้งค่า DB_HOST, DB_PORT, DB_USER, DB_PASSWORD ตามจริง (แนะนำบัญชีสิทธิ์จำกัด) ผ่านไฟล์ .env ของโปรเจกต์หรือ Environment variables ใน Portal

## รูปแบบรองรับ
- `htdocs/app/package.json` (npm script dev/start/serve) — combined Node project
- `htdocs/app/frontend/package.json` + `htdocs/app/backend/package.json` — split Node project; รองรับชื่อ client/web และ server/api ด้วย
- `htdocs/app/frontend/index.html` + `htdocs/app/backend/package.json` — static frontend + backend
- `htdocs/app/index.html` หรือ dist/build/out ที่มี index.html — static website (ถ้ามี npm package จะตรวจเป็น Node ก่อน ให้ตั้ง config ตามต้องการ)
- Legacy `.js`, `.jhtml`, `.ts`, `.tsx`, `.jsx`, `.mjs` แบบ JSampp เดิมยังทำงาน (ไม่ใช่ process ที่ Portal จัดการ)

npm script ต้องรันเซิร์ฟเวอร์จริงและรับ PORT/HOST ที่กำหนด สำหรับ Next.js/Vite สคริปต์มาตรฐานจะเติม CLI flags ให้ สำหรับ framework อื่นต้องปรับ script ให้รองรับค่าจาก environment; npm workspaces/monorepo ที่ซับซ้อน, Docker, Python/PHP และ framework เฉพาะทางไม่รองรับอัตโนมัติ อาจต้องสร้าง npm script เอง หากโปรเจกต์ไม่ฟังพอร์ตที่กำหนดภายใน 90 วินาที ระบบจะแจ้งข้อผิดพลาดและหยุดบริการที่เริ่มไปแล้ว การติดตั้งครั้งแรกต้องใช้อินเทอร์เน็ตและ npm registry ที่เข้าถึงได้ ไม่มีการ build production อัตโนมัติ; สามารถกำหนด npm script ที่ build แล้ว start เองได้

## Config
Portal บันทึก `jsampp-project.json` ในโฟลเดอร์โปรเจกต์ ตัวอย่าง:
```json
{
  "services": [
    {"role":"frontend","dir":"frontend","script":"dev","port":3000,"env":{},"install":true},
    {"role":"backend","dir":"backend","script":"start","port":4000,"env":{},"install":true}
  ],
  "publicDir":"", "spa":true, "apiPrefix":"/api", "mount":"host", "keepPrefix":false
}
```
ค่า mount: host ใช้โดเมนย่อย `.localhost` ที่สร้างจากชื่อโปรเจกต์และ hash เพื่อเลี่ยงชนกัน เส้นทาง `/ชื่อโปรเจกต์/` redirect ไปยัง origin นั้น; mount: path ใช้ URL เดิมและต้องตั้ง base path ของ framework ให้เข้ากัน (Next.js basePath ให้เปิด keepPrefix) ระบบส่ง `/api` ไปยัง backend โดยตัด prefix ชื่อโปรเจกต์ออก ใช้ relative API URL เพื่อลด CORS ไม่แก้โค้ดของโปรเจกต์โดยอัตโนมัติ หากพอร์ตชนให้เปลี่ยนใน Portal ก่อนเริ่มใหม่

## ความปลอดภัย
เว็บ 8080 และ Control Server 8081 แยก HTTP listener/Origin (ยัง process Electron เดียวกัน) DB Studio อยู่ที่ `http://127.0.0.1:8081/jsadmin/` URL เดิม redirect ได้ Portal ต้องเปิดผ่าน Control Panel เพื่อรับ token แบบสุ่มเฉพาะรอบการเปิดเว็บ; ไม่เผย token ผ่าน query string และ API ตรวจ host/origin/authorization เปลี่ยนพอร์ต Admin ได้ก่อน Start Web ห้ามเปิดบริการเหล่านี้สู่ public network ไม่มี OS sandbox สำหรับโค้ด Node หรือ legacy script; npm scripts และ dependencies รันด้วยสิทธิ์ผู้ใช้ จึงต้องเชื่อถือโค้ด ห้ามเก็บความลับใน public directory ค่า env ใน config เป็น plain text (ไฟล์ถูกป้องกันจาก JSampp Web Server แต่ไม่ใช่ encrypted vault); ใช้ .env ที่ไม่ commit หรือ secret manager สำหรับข้อมูลจริง ไม่แชร์ config ที่มีรหัสผ่าน ใช้รหัส DB Studio ใหม่ทันทีเมื่อ login ครั้งแรก

## ตัวอย่าง
- fullstack-demo — frontend static + Node backend ไม่ต้องดาวน์โหลด dependencies
- combined-demo — Node แบบรวม frontend/backend ไม่ต้องดาวน์โหลด dependencies
- next-test — ตัวอย่างเดิม Next.js แบบแยก (ต้อง npm registry และ MariaDB); ตั้ง DB ก่อนใช้งาน

## ผลการทดสอบและข้อจำกัด
`npm test` ทดสอบด้วย Node.js 22 บน Linux: ตรวจจับโปรเจกต์, Portal auth, host/origin, redirect, dotfile, symlink, encoded path, Start/Stop และ HTTP forwarding ของ Node fixture ผ่าน 7/7 (รวม suite parent) ยังไม่ได้ build Electron, ทดสอบ Windows/macOS process shutdown จริง, ติดตั้ง npm dependencies ของ Next/Vite จริง หรือรัน MariaDB และ DB Studio end-to-end ระบบยังไม่ได้เพิ่ม automatic backup scheduling, runtime version manager, TLS/HTTPS, plugin system หรือ query profiler ใหม่; DB Studio เดิมยังมี export/import, ER diagram, SQL editor และ backup ก่อน upgrade อยู่แล้ว ไม่มี auto-run ของ npm scripts เมื่อเพียงวางไฟล์ เพื่อไม่ให้เกิดการรันโค้ดที่ไม่เชื่อถือ
