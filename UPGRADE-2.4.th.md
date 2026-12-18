# JSampp Workspace 2.4.0 — Workspace Tools

อัปเกรดจาก 2.3.0 โดยรักษา Portal, DB Studio และโครงสร้าง htdocs เดิม ไม่รวมฐานข้อมูลจริง, รหัสผ่าน, CA private key, node_modules หรือ binary installer ไว้ใน ZIP

## ติดตั้ง / ย้ายข้อมูล

สำรอง htdocs, mariadb/data และไฟล์ settings.json ของเดิมก่อน (ปิด MariaDB ให้เรียบร้อยก่อนสำเนา physical data) แตก ZIP ไปที่โฟลเดอร์ใหม่ ไม่แตกทับข้อมูลเก่า แอปที่ติดตั้งแบบ Setup.exe ใช้ Documents/JSAdmin ส่วน Source ใช้โฟลเดอร์โปรแกรมเป็นค่าเริ่มต้น; settings.json ใน Electron userData อาจยังชี้ไปที่โฟลเดอร์เดิม ให้ตรวจ Web Root และ dataRoot ก่อนเริ่ม MariaDB ห้ามเปิดสองโปรแกรมกับฐานข้อมูลเดียวกันพร้อมกัน

- Windows: เปิด `Start-JSampp.bat` หรือ `npm ci` แล้ว `npm start`
- macOS: ติดตั้ง Node.js ที่เข้ากันได้ก่อน ใช้ Terminal `chmod +x Start-JSampp.command && ./Start-JSampp.command` หรือ `npm ci && npm start` ถ้าต้องการ MariaDB บน macOS ใช้ `brew install mariadb` เอง (ไม่ต้อง `brew services start mariadb` หากจะให้ JSampp ควบคุม) โปรแกรมค้นหา Homebrew MariaDB ใน `/opt/homebrew/opt/mariadb` หรือ `/usr/local/opt/mariadb` สำหรับข้อมูลใหม่เท่านั้น; ถ้าไม่พบ ให้ตั้ง `mariadbBasedir` ใน settings.json เป็นโฟลเดอร์ที่มี `bin/mariadbd` และ `bin/mariadb-install-db` อย่าเปลี่ยนเวอร์ชันของฐานข้อมูลจริงโดยไม่มี backup. การติดตั้ง MariaDB แบบดาวน์โหลดอัตโนมัติยังจำกัด Windows x64/Linux x64 ตามระบบเดิม
- Linux: `npm ci && npm start` (ต้องมี Electron system libraries)
- จาก Control Panel กด **Open Project Portal > Workspace Tools**. DB Studio/Portal ยังอยู่ที่ `127.0.0.1:8081` โดยค่าเริ่มต้น ต้องใช้ Portal ที่เปิดจาก Panel เพื่อรับ token

## 1. Automatic Backup Scheduler

Workspace Tools > Backups: กรอกชื่อฐานข้อมูลคั่น comma เช่น `my_app, demo`, ตั้ง interval 1–720 ชั่วโมง, retention 1–365 ไฟล์, เปิด schedule หรือกดสำรองตอนนี้. สำรองแบบ logical dump เป็น `.sql.gz` ผ่าน MariaDB dump client ใน basedir; ต้องเปิด MariaDB. ใช้ `--single-transaction --quick` และรวม routines, events, triggers. สำหรับ InnoDB เป็น snapshot ที่สอดคล้องกันเมื่อไม่มี DDL ระหว่าง dump; ไม่รับประกัน consistency ของ non-transactional tables. ระบบไม่สำรอง users/grants หรือ system schemas; เก็บแยกต่างหากตามความต้องการ. ไฟล์อยู่ใน `<dataRoot>/mariadb/backups/scheduled`. Retention ลบเฉพาะไฟล์ backup ที่สร้างตามรูปแบบชื่อของระบบ หลังสร้างไฟล์ใหม่สำเร็จ. ไม่ลบ backup physical ก่อน upgrade.

ทำงานเมื่อ JSampp เปิดและ MariaDB ทำงานเท่านั้น ไม่ใช่ OS scheduler; เมื่อปิดโปรแกรมจะรอการสำรองที่กำลังทำอยู่. ถ้าผิดพลาด จะบันทึก error และลองรอบถัดไป. Backups ไม่เข้ารหัส; ปกป้องโฟลเดอร์และสำเนานอกเครื่อง. Restore ยังเป็น manual: แตก `.sql.gz` เป็น `.sql` แล้ว import ด้วย DB Studio หรือ MariaDB client ไปยัง instance ทดสอบก่อน ตรวจชื่อ schema ใน dump และระวังเขียนทับข้อมูล. ไม่แนะนำ restore ทับ production.

## 2. Node.js Runtime Manager

Workspace Tools > Node.js: ดู LTS releases จาก nodejs.org หรือระบุเวอร์ชัน exact เช่น `22.16.0` (ตัวอย่างรูปแบบ ไม่ใช่คำแนะนำเวอร์ชันล่าสุด) แล้วติดตั้ง. ดาวน์โหลด official archive ตาม OS/arch, ต้องมี SHA-256 ตรงกับ official SHASUMS256.txt, แตกด้วย tar (Windows 10/11 มี tar.exe ใน System32; macOS/Linux ต้องมี tar), ตรวจ node --version และ npm CLI. ยังไม่ตรวจลายเซ็น GPG ของ checksum. เก็บภายใน Electron userData/node-runtimes. ที่ Project Settings เลือก `system` หรือกรอกเวอร์ชันที่ติดตั้ง แยก frontend/backend ได้. npm ใช้ executable ของ runtime นั้นและเติม PATH ให้ subprocess. หยุดโปรเจกต์ก่อนเปลี่ยนเวอร์ชัน; native dependency อาจต้องติดตั้งใหม่ด้วย runtime ที่เลือก. การถอน runtime ทำด้วยตนเองหลังหยุดทุกโปรเจกต์และเปลี่ยน config แล้ว. Runtime Manager ไม่ติดตั้ง npm package ของโปรเจกต์จนกว่าจะกด Start และยืนยัน trust. npm scripts ไม่ใช่ sandbox.

## 3. Local HTTPS

Workspace Tools > Local HTTPS: เปิดที่ port 8443 โดยค่าเริ่มต้น. สร้าง CA ต่อเครื่องและ leaf certificate อายุ 180 วันสำหรับ localhost และโดเมนโปรเจกต์ที่ค้นพบ. เปิดเฉพาะ 127.0.0.1; Web HTTP เดิมยังใช้งานได้. HTTPS ไม่ครอบคลุม DB Studio/Portal ซึ่งยังแยก origin เดิมและไม่ให้โปรเจกต์ proxy เข้า admin port. กดอัปเดตใบรับรองเมื่อเพิ่มโปรเจกต์หรือใกล้หมดอายุ. Download Local CA (.pem) เป็น public cert เท่านั้น. ห้ามส่ง ca-key.pem ให้ผู้อื่น.

ก่อน trust ตรวจว่าไฟล์ CA มาจากโปรแกรมของตนเอง. Windows: เปิด Certificate Manager สำหรับ Current User (`certmgr.msc`) และ Import CA เข้า Trusted Root Certification Authorities (อาจเปลี่ยนนามสกุลไฟล์เป็น .cer สำหรับ UI). macOS: เปิด Keychain Access, import CA ลง login keychain และกำหนด trust สำหรับ SSL ตามความจำเป็น. Browser บางตัวมี trust store ของตัวเอง. อย่าปิด certificate validation. ถอน trust เมื่อเลิกใช้; การปิด HTTPS ไม่ถอน trust โดยอัตโนมัติ. หาก CA เสียหาย/หมดอายุ ให้ถอนใบเก่าออกจาก trust store ก่อน ปิด JSampp และสำรอง/ย้ายโฟลเดอร์ `local-ca` ใน userData แล้วเปิดสร้างใหม่. CA private key อยู่ใน userData/local-ca และได้รับสิทธิ์ไฟล์จำกัดบน POSIX; โปรแกรมอื่นที่รันด้วยสิทธิ์บัญชีเดียวกันยังเข้าถึงได้. ไม่ใช้กับ production.

## 4. Plugins (API v1)

Workspace Tools > Plugins: วาง JSON manifest ตัวอย่างจากปุ่มโหลดตัวอย่าง หรือ `examples/starter-plugin.json`. กด Install, Enable, เลือก template และตั้งชื่อโฟลเดอร์โปรเจกต์ (ตัวเล็ก ตัวเลข ขีดกลาง) แล้ว Create. ปลั๊กอินสร้างไฟล์ข้อความเท่านั้น ไม่ overwrite โปรเจกต์เดิม, ไม่รับ path traversal, ไม่ execute hooks ใน Electron. สามารถ Disable หรือ Remove โดยไม่ลบโปรเจกต์ที่สร้างไว้. API v1 ไม่รองรับ native plugins, marketplace, arbitrary IPC, background hooks หรือ code execution ใน Electron. Template อาจมี executable npm scripts: ตรวจโค้ดก่อน Start. Manifest จำกัดขนาด request 64 KiB.

## 5. Next.js + MariaDB

ตัวอย่าง `htdocs/next-test` และ `sample-htdocs/next-test` มี frontend/backend แยกกัน. เปิด MariaDB, ไป Portal แล้วกด **สร้าง DB** ที่ next-test (ต้องหยุดโปรเจกต์ก่อน). สร้าง schema และบัญชีแบบสุ่มที่เข้าถึงเฉพาะ schema นี้; ใส่ DB_* ใน config ของ backend โดยอัตโนมัติ. กด Start แล้วเปิด URL `http://localhost:8080/next-test/`. กรอก todo เพื่อทดสอบ API และ persistence. ไม่ส่ง root password ให้ Node project. DB credentials เก็บใน `jsampp-project.json` แบบ plaintext ภายในโฟลเดอร์ project (protected web path; user-level filesystem access still possible) อย่าขึ้น Git หรือส่ง ZIP ที่มี config จริง. หากตั้งค่า DB_* ไว้แล้ว ระบบไม่เขียนทับ. กรณีแอปอื่นต้องใช้ migrations หรือ permission เพิ่ม ให้ปรับเองแบบ least privilege.

## 6. Electron และ E2E verification

`npm test` รัน Node unit/integration tests ไม่ต้องมี Electron/MariaDB. `npm run test:electron` ใช้ Electron จริง เปิด BrowserWindow และทดสอบ renderer isolation, เปิด Portal/ปิด service ด้วย temporary data root. `npm run dist` สร้าง Windows NSIS; `npm run dist:mac` สร้าง macOS DMG บน macOS. GitHub Actions `.github/workflows/verify.yml` มี jobs สำหรับ Windows/macOS smoke + build และ Next.js/MariaDB E2E บน Linux. อัปโหลด source ไป GitHub (อย่าอัปโหลดข้อมูลส่วนตัว) แล้วเปิด Actions > JSampp cross-platform verification > Run workflow. Build artifacts อยู่ใน job artifacts หาก workflow ผ่าน. DMG/EXE ยังไม่ sign/notarize; สำหรับแจกจ่ายจริงต้องทำ signing/notarization ด้วย credentials ของเจ้าของโปรเจกต์.

สำหรับ E2E เอง ใช้ MariaDB local disposable instance ที่ root ผ่าน TCP ได้ ตั้ง `JSAMPP_E2E_DISPOSABLE=yes`, `JSAMPP_E2E_DB_PASSWORD` และ `JSAMPP_E2E_DB_PORT` (default 3306), `JSAMPP_E2E_DUMP=yes` ถ้าต้องการทดสอบ dump จริง และ `JSAMPP_E2E_MARIADB_BASE` ถ้า dump client ไม่อยู่ใน `/usr/bin`. รัน `npm run test:e2e`. สคริปต์สร้าง database/account ชั่วคราว ตรวจ frontend + API POST/GET + SQL query + optional gzip backup แล้วลบเฉพาะ database/account ที่สร้าง ห้ามชี้ไป production.

## สถานะทดสอบที่ส่งมอบ

Linux Node 22: ทดสอบจริงด้วย `npm test` (ดู TEST-RESULTS.txt). ทดสอบ HTTPS socket พร้อม verify CA/host; plugin lifecycle, backup schedule/retention, การป้องกัน checksum mismatch, managed runtime ผ่าน archive fixture, database grant/config ผ่าน mock, และระบบเดิม. ไม่มี MariaDB server หรือ Electron binaries ติดตั้งในสภาพแวดล้อมที่สร้าง ZIP และไม่สามารถ resolve npm registry/nodejs.org ได้. จึงยังไม่ได้ทดสอบการดาวน์โหลด Node จริง, Next/MariaDB E2E จริง, Windows/macOS Electron UI, หรือ build installers. Workflow และสคริปต์เป็นเครื่องมือทดสอบที่เพิ่มเข้ามา ไม่ใช่หลักฐานว่า CI ผ่านแล้ว.
