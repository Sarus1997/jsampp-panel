**2.6.0** · [เริ่มที่นี่ วิธี build บน Windows และจัดการ Node.js กับ MariaDB](START-HERE.th.md) คู่มือเดิมด้านล่างเป็นข้อมูลของรุ่นก่อนหน้า

> **v2.5.3 Project Portal:** [Next.js startup diagnostic and retry improvements](HOTFIX-2.5.3.th.md)

> **v2.5.2 DB Studio:** [Light/Dark, motion, stability and SQL pagination](UPGRADE-2.5.2.th.md)

> **v2.5.1 Hotfix:** แก้ปุ่ม Start/Stop เว็บเซิร์ฟเวอร์ค้าง — [วิธีอัปเกรดโดยไม่ทับข้อมูล](HOTFIX-2.5.1.th.md)

> **v2.5.3 Distribution:** ดู [คู่มือ Packaging และ GitHub Releases](RELEASE-2.5.th.md) สำหรับคำสั่ง build ใหม่, online installer, ข้อมูลผู้ใช้ และข้อจำกัดก่อนเผยแพร่

> **2.4.0:** [คู่มือ Workspace Tools และการอัปเกรด](UPGRADE-2.4.th.md) — Node.js Runtime, Backups, HTTPS, Plugins และการทดสอบข้ามระบบ

# ใหม่ใน 2.3.0: [คู่มือ Project Portal และการอัปเกรด](UPGRADE-2.3.th.md)

DB Studio แยก origin และเพิ่ม Portal จัดการโปรเจกต์ Node.js; รายละเอียดของระบบเดิมด้านล่างอาจใช้ URL หรือขั้นตอนเวอร์ชันก่อนหน้า

# JSAMPP — เว็บเซิร์ฟเวอร์ JavaScript + MariaDB + DB Admin (สไตล์ XAMPP)

[English](README.md) | **ภาษาไทย**


| ส่วน | ทำหน้าที่ |
|---|---|
| เว็บเซิร์ฟเวอร์ JS | รันไฟล์ `.js .jhtml .mjs .ts .jsx .tsx` ใน `htdocs` ทุกครั้งที่เปิดหน้า (เหมือน PHP) |
| MariaDB | SQL Server จริง (พกพา ไม่ต้องติดตั้งลงเครื่อง) |
| DB Admin | หน้าจัดการฐานข้อมูลในตัว (คล้าย phpMyAdmin) เข้าที่ `http://localhost:8080/jsadmin/` |

## ไฟล์โปรเจกต์เก็บที่ไหน
**ที่เก็บข้อมูล:** เมื่อรันจากโฟลเดอร์โปรแกรม (`Start-JSAMPP.bat` หรือ `npm start`) `htdocs/` และ `mariadb/` อยู่ในโฟลเดอร์โปรแกรมเลย ตรวจตำแหน่งข้อมูลเดิมก่อนเปลี่ยนโฟลเดอร์ แอปไม่ย้ายข้อมูลเดิมอัตโนมัติ ส่วนแบบติดตั้งด้วย Setup.exe ยังใช้ `Documents/JSAdmin`

แบบติดตั้ง: `Documents/JSAdmin/htdocs/` (ถ้าใช้ OneDrive อาจอยู่ใต้ `OneDrive/Documents`) โปรแกรมสร้างโฟลเดอร์และใส่ไฟล์ตัวอย่างให้เอง ทั้งตอนติดตั้งด้วย Setup.exe และตอนเปิดโปรแกรม ถ้าโฟลเดอร์มีไฟล์อยู่แล้วจะไม่เขียนทับ

## หน่วยความจำ (RAM)
ปิดโปรแกรม แล้วแก้ `"memoryProfile"` ใน `settings.json` (Windows: `%APPDATA%\JSAMPP Panel\`)

| ค่า | buffer pool | การเชื่อมต่อสูงสุด |
|---|---|---|
| `low` | 64 MB | 20 |
| `normal` | 128 MB | 60 |
| `high` | 512 MB | 150 |

ค่าเริ่มต้น `auto` เลือก `low` เมื่อเครื่องมี RAM ต่ำกว่า 6 GB นอกนั้นใช้ `normal` · เว็บเซิร์ฟเวอร์จำกัด POST ไว้ 10 MB และเก็บ cache โค้ดที่แปลงแล้วไม่เกิน 200 ไฟล์

## ติดตั้งและเปิดใช้
1. ติดตั้ง Node.js 18+ แล้วเปิด Terminal ในโฟลเดอร์นี้
2. `npm install` (ถ้า Electron ติดตั้งไม่สำเร็จ ดู "แก้ปัญหา" ด้านล่าง)
3. `npm start` แล้วกดปุ่ม **ติดตั้ง MariaDB** ในโปรแกรม (ดาวน์โหลดอัตโนมัติครั้งเดียว) หรือสั่งล่วงหน้าด้วย `npm run setup`
4. กด **เริ่ม** ที่เว็บเซิร์ฟเวอร์และ MariaDB แล้วกด **เปิด DB Admin**

### ทำตัวติดตั้งที่รวม MariaDB มาให้ในตัว (Windows)
```
npm run setup     # ดาวน์โหลด MariaDB ลง runtime/
npm run dist      # ได้ตัวติดตั้ง .exe ใน dist/ ที่รวม runtime ไว้แล้ว
```
รองรับการติดตั้งอัตโนมัติ: **Windows x64** และ **Linux x64** (ระบบอื่นให้ติดตั้ง MariaDB เอง แล้วใส่ `"mariadbBasedir": "/ที่/ติดตั้ง"` ในไฟล์ settings.json)

## DB Admin — ฟังก์ชัน
เปิดที่ `http://localhost:8080/jsadmin/` (หรือกดปุ่ม **เปิด DB Admin** ในโปรแกรม)

**เซิร์ฟเวอร์**
- สร้าง/ลบฐานข้อมูล (เลือก collation)
- ผู้ใช้: เพิ่ม/ลบ/เปลี่ยนรหัสผ่าน, ดูสิทธิ์, **ให้/เพิกถอนสิทธิ์ระดับฐานข้อมูล/ตาราง/คอลัมน์**
- **โปรเซส:** รายการคำสั่งที่กำลังรัน รีเฟรชอัตโนมัติ และปุ่ม Kill
- เซิร์ฟเวอร์: เวอร์ชัน/สถิติ, storage engines, character sets, binary logs, ค้นหาตัวแปร

**ฐานข้อมูล**
- รายการตาราง, **ค้นหาข้ามทุกตาราง**, **แผนผัง ER** (ลากกล่องจัดวาง เส้นคือ foreign key)
- **View / Procedure / Function / Trigger / Event:** ดูโค้ด แก้ใน SQL ลบ และสร้างใหม่จากแม่แบบ
- สร้างตารางผ่านฟอร์ม
- **ส่งออก:** เลือกตาราง, รูปแบบ SQL / CSV / JSON / XML, เฉพาะโครงสร้าง / เฉพาะข้อมูล / ทั้งคู่, ใส่หรือไม่ใส่ DROP TABLE, บีบอัด `.gz`
- นำเข้าไฟล์ `.sql`

**ตาราง**
- เรียกดูแบบแบ่งหน้า ค้นหา เรียงลำดับ; แก้ไข/คัดลอก/ลบแถว; **เลือกหลายแถว** แล้วลบหรือส่งออก (CSV/JSON/SQL)
- เพิ่มแถวทีละหลายแถว (1–10); **อัปโหลดไฟล์เข้าคอลัมน์ BLOB** และดาวน์โหลดกลับ
- **นำเข้า CSV:** เลือกตัวคั่น (ตรวจให้อัตโนมัติ), จับคู่คอลัมน์, ค่าว่างเป็น NULL, ส่งเป็นชุดละ 1,000 แถว
- โครงสร้าง: **แก้คอลัมน์** (ชื่อ/ชนิด/ค่าเริ่มต้น/AUTO_INCREMENT/คอมเมนต์), เพิ่ม/ลบคอลัมน์, เพิ่ม/ลบ index, **เพิ่ม/ลบ foreign key**, คำสั่ง CREATE
- จัดการ: เปลี่ยนชื่อ, เปลี่ยน engine / collation / AUTO_INCREMENT / คอมเมนต์, **คัดลอกตาราง** (มีหรือไม่มีข้อมูล, ข้ามฐานข้อมูลได้), **ย้ายตารางข้ามฐานข้อมูล**, ANALYZE / OPTIMIZE / CHECK / REPAIR / CHECKSUM, ล้างข้อมูล, ลบ

**ช่อง SQL (ทุกระดับ)**
- รันหลายคำสั่ง (รวมถึง CREATE PROCEDURE/TRIGGER ที่มี `;` ข้างใน ไม่ต้องใช้ DELIMITER), Ctrl + Enter
- ประวัติคำสั่ง, บุ๊กมาร์ก (เก็บในเบราว์เซอร์), ปุ่ม EXPLAIN
- เติมคำอัตโนมัติ (กด Tab) จากคำสั่ง SQL ชื่อตาราง และคอลัมน์
- เลือกจำนวนแถวสูงสุดที่แสดง (สูงสุด 20,000) และส่งออกผลลัพธ์เป็น CSV
- ตารางที่ไม่มี primary key จะระบุแถวด้วยค่าทุกคอลัมน์ที่เทียบได้ ถ้ามีแถวซ้ำกันทุกค่า การแก้/ลบจะกระทบแถวแรกที่ตรงเท่านั้น

**การเข้าสู่ระบบ:** ครั้งแรกใช้ `root` / `root` แล้วระบบจะบังคับตั้งรหัสผ่านใหม่ (อย่างน้อย 8 ตัว) ก่อนใช้งาน

**ยังไม่มี:** ตัวออกแบบ ER ที่แก้โครงสร้างจากแผนผัง (ตอนนี้ดูได้อย่างเดียว)

## MariaDB
- ฟังเฉพาะ `127.0.0.1` พอร์ตเริ่มต้น 3306 (แก้ได้ในโปรแกรม) ผู้ใช้ `root`
- รหัสผ่าน root สุ่มให้ตอนสร้างครั้งแรก กดปุ่ม **คัดลอกรหัสผ่าน root** ในโปรแกรม (เอาไปใช้กับ HeidiSQL, DBeaver ฯลฯ ได้)
- ข้อมูลอยู่ที่ `mariadb/data` สำรองข้อมูลโดยหยุด MariaDB แล้วคัดลอกโฟลเดอร์นี้ หรือส่งออกจาก DB Admin
- ปิดโปรแกรมแล้ว MariaDB จะถูกปิดอย่างสุภาพให้เอง

### ใช้ในสคริปต์
ทุกชนิดไฟล์มีตัวแปร `mariadb`:
```js
await mariadb.query('CREATE DATABASE IF NOT EXISTS shop CHARACTER SET utf8mb4');
const shop = mariadb.use('shop');
await shop.query('CREATE TABLE IF NOT EXISTS products (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100), price DECIMAL(10,2))');
await shop.query('INSERT INTO products (name, price) VALUES (?, ?)', ['กาแฟ', 55]);
const rows = await shop.query('SELECT * FROM products WHERE price > ?', [20]); // -> [{id, name, price}, ...]
```
ในไฟล์ `.ts/.tsx/.jsx/.mjs` รับจากพารามิเตอร์: `export default async ({ mariadb }) => ...`
ใส่ค่าด้วย `?` เสมอ ห้ามต่อสตริง SQL เอง (กัน SQL injection) ดูตัวอย่างที่ `sample-htdocs/db-demo.js`

## เว็บเซิร์ฟเวอร์ JS (สรุป)
ไฟล์ `.js` ใช้ `echo()`, `$_GET`, `$_POST`, `$_SERVER`, `header()`, `status()`, `await` ได้เลย
ไฟล์ `.mjs .ts .jsx .tsx` ใช้ `export default` เป็นฟังก์ชันที่รับ `{ $_GET, $_POST, $_SERVER, echo, header, status, req, res, mariadb }`
ไฟล์ `.jhtml` เขียน HTML ผสม `<?js ... ?>` ดูตัวอย่างทั้งหมดที่ `sample-htdocs/`

## จัดโปรเจกต์ และเขียนให้พกไปที่อื่นได้
**แยกโฟลเดอร์ต่อโปรเจกต์** วางไว้ใต้ `htdocs/` ได้เลย แต่ละโฟลเดอร์เปิดที่ `/ชื่อโฟลเดอร์/` และตั้งค่าแยกกันได้ด้วยไฟล์ `jsadmin.json` ในโฟลเดอร์นั้น:

| `jsadmin.json` | ใช้เมื่อ |
|---|---|
| ไม่มีไฟล์ | เขียนหน้าเว็บแบบ jsadmin (`.js .tsx` ฯลฯ รันทุกคำขอ) |
| `{ "mode": "static" }` | หน้าบ้านที่ build แล้ว (HTML/CSS/JS) ส่งเป็นไฟล์เฉยๆ ไม่รันโค้ด; `/about` เปิด `about.html` ให้ |
| `{ "mode": "static", "spa": true }` | React/Vue/Svelte แบบ SPA — เส้นทางที่ไม่มีไฟล์จริงจะส่ง `index.html` (เปลี่ยนไฟล์ได้ด้วย `"index"`) |
| `{ "proxy": "http://localhost:3000" }` | ส่งต่อไปยังเซิร์ฟเวอร์ของคุณเอง (Express, Vite dev server รวม HMR/WebSocket) ตัด `/ชื่อโฟลเดอร์` ออกก่อนส่งต่อ ใส่ `"keepPrefix": true` ถ้าต้องการให้คงไว้ |

โครงที่แนะนำ — หนึ่งโปรเจกต์ต่อหนึ่งฐานข้อมูล (และถ้าเป็นโปรเจกต์จริงให้สร้างผู้ใช้ MariaDB แยกใน DB Admin แท็บ "ผู้ใช้" แทนการใช้ root):
```
htdocs/
  shop/          หน้าเว็บแบบ jsadmin: index.js + lib/ (ตัวอย่างใน sample-htdocs/shop)
  shop-front/    หน้าบ้านที่ build แล้ว  + jsadmin.json {"mode":"static","spa":true}
  myapp/         jsadmin.json {"proxy":"http://localhost:3000"}  (แอป Express ของคุณรันเอง)
```
อยากเก็บโค้ดไว้นอก `Documents/JSAdmin` (เช่นในโฟลเดอร์ git ของคุณ) กด **เปลี่ยนโฟลเดอร์** ในโปรแกรมให้ชี้ไปที่นั่นได้เลย

**ส่วนที่ใช้ได้เฉพาะใน jsadmin:** `echo`, `$_GET/$_POST/$_SERVER`, `header()`, `status()`, ตัวแปร `mariadb`, ไฟล์ `.jhtml`, รูปแบบ `export default ({ ... }) =>`, JSX ที่เรนเดอร์เป็นสตริง (ไม่ใช่ React) และการที่ไฟล์ถูกรันใหม่ทุกคำขอ (ตัวแปรระดับโมดูลไม่คงอยู่ข้ามคำขอ)
**ส่วนที่พกไปได้:** ตรรกะ JS/TS ล้วน, SQL, หน้าบ้านที่ build แล้ว และแอป Node ธรรมดาที่รันเองผ่าน `proxy`

วิธีเขียนให้พกได้ (ตัวอย่างจริงอยู่ที่ `sample-htdocs/shop/`):
1. เก็บตรรกะไว้ใน `lib/*.js` เป็นฟังก์ชันที่รับค่าเข้าและคืนข้อมูล ไม่เรียก `echo`/`$_GET` ในนั้น
2. ให้ไฟล์หน้าเว็บบางๆ: อ่านค่า → เรียก `lib` → `echo`
3. เข้าถึงฐานข้อมูลผ่านโมดูลเดียว (`lib/db.js`) ที่ใช้ `mariadb` เมื่อรันใน jsadmin และใช้ `mysql2` ตามค่า `DB_HOST DB_PORT DB_USER DB_PASSWORD DB_NAME` เมื่อรันที่อื่น — ผมทดสอบแล้วว่าโมดูล `lib/products.js` ไฟล์เดียวกันรันได้ทั้งในหน้าเว็บ jsadmin และใน Node ธรรมดา
4. ย้ายไปที่อื่น: คัดลอกฐานข้อมูลด้วย DB Admin → ส่งออก `.sql` แล้วนำเข้าที่ปลายทาง และเขียนตัวห่อบางๆ (Express/Fastify) เรียก `lib/` เดิม

## ความปลอดภัย
- เว็บเซิร์ฟเวอร์และ DB Admin เปิดเฉพาะ `127.0.0.1` (เหมือน phpMyAdmin ของ XAMPP ที่ใครใช้เครื่องนี้ก็เข้าได้) DB Admin ใช้บัญชี root จึงอย่าเปิดพอร์ตเว็บออกเครือข่าย
- DB Admin ปฏิเสธคำขอที่ไม่ได้เข้าด้วยชื่อ localhost/127.0.0.1 และคำสั่งแก้ไขต้องมี header พิเศษ (กันเว็บอื่นแอบยิงคำสั่งเข้ามา)
- สคริปต์ใน htdocs เข้าถึง `fs` ได้ ใช้กับโค้ดที่เชื่อถือได้เท่านั้น
- ตัวติดตั้งตรวจ checksum ของ MariaDB (จาก archive.mariadb.org) เมื่อดึงค่าได้ ถ้าดึงไม่ได้จะแจ้งเตือนในบันทึกแล้วทำต่อ

## แก้ปัญหา
- **`Electron failed to install correctly`:** ลบ `node_modules\electron` แล้วรัน `npm install electron --foreground-scripts` (ถ้าโหลดไม่ได้ ลองเน็ตอื่น/ปิดแอนตี้ไวรัสชั่วคราว หรือตั้ง `ELECTRON_MIRROR`)
- **พอร์ต 3306 ชน** (เช่นมี XAMPP/MySQL เปิดอยู่): เปลี่ยนพอร์ตของ MariaDB ในโปรแกรม
- **DB Admin ขึ้น "เชื่อมต่อ MariaDB ไม่ได้":** กด เริ่ม ที่แถว MariaDB ก่อน แล้วกด "ลองใหม่"


## หน้าตา (macOS design)
ทั้งแผงควบคุมและ DB Studio ใช้ภาษาดีไซน์แบบ macOS: โทเคนสีสว่าง/มืด, ฟอนต์ SF, ปุ่มแบบ bezel, segmented control, sheet/dialog แบบเลื่อนลง, toast แบบ notification และอนิเมชันแบบ spring
- `renderer/styles.css` โทเคน+เลย์เอาต์ · `renderer/macos.css` องค์ประกอบหน้าต่าง · `renderer/anim.css` อนิเมชัน
- `admin/macos.css` + `admin/anim.css` สำหรับ DB Studio (ลบบรรทัด `<link>` ใน `index.html` เพื่อกลับหน้าตาเดิมของ DB Studio)
- บน macOS หน้าต่างใช้ปุ่มจริง + vibrancy · บน Windows/Linux หน้าต่างไร้กรอบพร้อมปุ่ม traffic light ที่ทำงานได้
- ไอคอนอยู่ใน `build/` (`icon.ico`, `icon.icns`, `icon.png`) · สร้างตัวติดตั้ง: `npm run dist` (Windows), `npm run dist:mac`, `npm run dist:linux`

## v2.1 — ธีม, อนิเมชัน และอัปเดตเซิร์ฟเวอร์

**ธีม 8 แบบ** (ตั้งค่า → ธีม): macOS, Midnight, Aurora, Terminal, Nord, Dracula, Sunset, Paper (คอนทราสต์สูง) — ใช้กับทั้งแผงควบคุมและ DB Studio (DB Studio ตามธีมของแผงควบคุมโดยอัตโนมัติ และเลือกเองได้ในหน้า Settings ของมัน)
อยากเพิ่ม/แก้สี: แก้ตาราง `SKINS` ใน `scripts/gen-themes.js` แล้วรัน `npm run themes`

**อนิเมชัน**: เต็มรูปแบบ / ลดลง / ปิด (ค่าเริ่มต้นตามการตั้งค่า "ลดการเคลื่อนไหว" ของระบบ)

**อัปเดต MariaDB โดยไม่ต้องลบแล้วติดตั้งใหม่** (ปุ่ม "อัปเดต" มุมขวาบน)
- ติดตั้งเวอร์ชันใหม่ไว้เคียงของเดิม (`runtime/mariadb-<เวอร์ชัน>`) แล้วสลับใช้งาน — ข้อมูลฐานข้อมูลอยู่นอกโฟลเดอร์โปรแกรม จึงไม่ถูกแตะต้อง
- ถ้า MariaDB กำลังทำงาน จะหยุดอย่างสุภาพ สลับ และเริ่มใหม่ให้เอง แล้วรัน `mariadb-upgrade` ปรับตารางระบบ
- อัปเกรดข้ามซีรีส์ (เช่น 11.4 → 11.8) จะสำรองโฟลเดอร์ข้อมูลไว้ที่ `<dataRoot>/mariadb/backups/` ก่อน
- เวอร์ชันใหม่เปิดไม่ขึ้น → ย้อนกลับเวอร์ชันเดิมให้อัตโนมัติ · กันการเปิดข้อมูลด้วยซีรีส์ที่เก่ากว่าที่เคยอัปเกรดแล้ว
- ตรวจ checksum ไฟล์ที่ดาวน์โหลด · ตรวจหาเวอร์ชันใหม่วันละครั้ง (ปิดได้) โดยอ่านรายการจาก archive.mariadb.org เท่านั้น

## เปิดใช้งานด้วยการคลิกครั้งเดียว

| ระบบ | ไฟล์ | ทำอะไร |
|---|---|---|
| Windows | `Start-JSAMPP.bat` | ดับเบิลคลิก → ครั้งแรกติดตั้งส่วนประกอบให้เอง (ต้องมี Node.js) ครั้งต่อไปเปิดทันที |
| Windows | `Start-JSAMPP-Hidden.vbs` | เปิดโดยไม่มีหน้าต่างดำ |
| Windows | `Create-Desktop-Shortcut.bat` | สร้างไอคอน "JSAMPP Panel" บน Desktop (ปักไว้ที่ Taskbar ได้) |
| macOS | `Start-JSAMPP.command` | ดับเบิลคลิก |
| Linux | `start-JSAMPP.sh` | ดับเบิลคลิก หรือ `./start-JSAMPP.sh` |

อยากได้ไฟล์ติดตั้งแบบ Setup.exe ที่ไม่ต้องมี Node.js: รัน `npm run dist` (ได้ไฟล์ใน `dist/`)
ความปลอดภัยดูใน [SECURITY.md](SECURITY.md)
