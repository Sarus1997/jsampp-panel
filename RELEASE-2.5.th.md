> คู่มือนี้อ้างถึงรุ่น 2.5.x สำหรับรุ่นปัจจุบันดู [คู่มือ 2.6.0](START-HERE.th.md)

# JSampp Workspace 2.5.3 — Distribution & Release

รุ่นนี้ต่อยอด Source 2.4.0 เน้น Packaging ที่รวมบริการเป็นแอปเดียว การแยกข้อมูลผู้ใช้ และ Release pipeline ที่ตรวจสอบก่อนเผยแพร่ ไม่ใช่ไฟล์ EXE/DMG ที่ build สำเร็จแล้ว

## 1. เริ่มต้นจาก GitHub (แนะนำ)

1. สร้าง repository แบบ Public แล้วแตก ZIP นำ **ไฟล์ภายใน `jsampp-panel/`** ขึ้น root ของ repository รวม `.github/` และ `.gitignore` ด้วย (ไม่ใช่ ZIP อย่างเดียว)
2. เปิด Settings → Actions → General ให้ใช้งาน Actions ได้ บัญชี/องค์กรต้องอนุญาตให้ workflow ขอ `contents: write` ใน release job
3. ตั้ง Repository variables ใน Settings → Secrets and variables → Actions ตามต้องการ:
   - `JSAMPP_NODE_VERSION` เวอร์ชันเต็มของ Node.js ที่รองรับ (ค่าเริ่มต้น 22.22.3; ไม่ได้อ้างว่าเป็น patch ล่าสุด)
   - `JSAMPP_MARIADB_VERSION` เวอร์ชันเต็มที่มี archive สำหรับ Windows x64 (แนะนำ pin เมื่อผ่านการทดสอบจริง; หากไม่ตั้ง ตัวติดตั้งเลือก LTS ที่พบ)
4. Push โค้ดและ tag ตรงกับ `package.json`:

```bash
git init
git add .
git commit -m "Release JSampp Workspace 2.5.3"
git branch -M main
git remote add origin https://github.com/YOUR-OWNER/YOUR-REPOSITORY.git
git push -u origin main
git tag v2.5.3
git push origin v2.5.3
```

5. เปิด Actions → Package and release JSampp ตรวจผลทุก job ทั้ง Windows x64, macOS Intel/Apple Silicon และ Ubuntu Node.js/MariaDB integration เมื่อผ่านทั้งหมดจะสร้าง **Draft Release** พร้อม SHA256SUMS.txt อัตโนมัติ ตรวจไฟล์ ลายเซ็น สิทธิ์แจกจ่ายและผลทดสอบก่อนกด Publish release ด้วยตนเอง
6. เมื่อเผยแพร่แล้ว ผู้ใช้ดาวน์โหลด `JSampp-Online-2.5.3-x64.exe` ได้จาก Releases ซึ่งจะดึง `JSampp-Offline-2.5.3-x64.exe` จาก tag เดียวกัน ตรวจ SHA-256 ที่ฝังไว้ตอน build แล้วเปิดตัวติดตั้งเต็ม ไม่ใช้ Git, npm หรือ Source Code บนเครื่องผู้ใช้

ห้ามแทนที่ asset เดิมด้วยไฟล์ที่ต่างกัน: online installer ผูกกับ hash ของไฟล์เต็ม หากแก้ไข build ให้เพิ่ม version และ tag ใหม่ ถ้า repository เป็น Private ตัวติดตั้ง online นี้จะดาวน์โหลดไม่ได้ เพราะไม่ได้ฝัง token ไว้ในแอป

## 2. Build บนเครื่องของตนเอง

ต้องใช้ Node.js >=22.12, npm และอินเทอร์เน็ตเพื่อดึง Electron/Runtime จาก upstream ที่ตรวจสอบ SHA-256 แล้ว

```bash
npm ci
npm test
npm run test:electron
```

Windows x64:

```powershell
npm run dist
# ต้องมี NSIS compiler (makensis.exe) สำหรับ online wrapper
$env:JSAMPP_REPOSITORY = "YOUR-OWNER/YOUR-REPOSITORY"
npm run dist:online
npm run dist:portable
```

`dist:online` สร้างตัวติดตั้งเต็มก่อน แล้วสร้าง online wrapper โดยอ่าน SHA-256 จากไฟล์เต็มจริง จึงต้องเผยแพร่ทั้งสอง EXE จาก build เดียวกัน ใช้ PowerShell ที่มากับ Windows เพื่อดาวน์โหลดและตรวจสอบไฟล์ ตั้ง execution policy เฉพาะ process สำหรับสคริปต์ที่ฝังมากับตัวติดตั้งเท่านั้น ไม่แก้ policy เครื่องและไม่ดาวน์โหลดสคริปต์มารัน `JSAMPP_MAKENSIS` ใช้ระบุ path compiler เมื่อไม่ได้อยู่ในตำแหน่งมาตรฐาน

macOS (ต้อง build บน architecture เดียวกับเครื่องเป้าหมาย):

```bash
npm run dist:mac
```

Linux: `npm run dist:linux` (AppImage, ต้องติดตั้งเครื่องมือ build ตามข้อกำหนด electron-builder; ยังไม่มี release job สำหรับ Linux)

`npm run dist:core` สร้างแพ็กเกจสำหรับทดสอบโดยไม่ดาวน์โหลด Node.js/MariaDB ไม่ใช่ Full Offline Installer `npm run dist` ไม่อนุญาต cross-build เพื่อป้องกันนำ binary ผิด OS/architecture ไปรวมใน installer

## 3. สิ่งที่อยู่ในแพ็กเกจ

- Windows x64 Full: Electron, Control Panel, Portal, DB Studio, Web Gateway, Backup Scheduler, Plugin Templates, Local HTTPS, Node.js/npm, MariaDB binary ที่ตรวจ SHA-256 จาก upstream
- macOS Intel/Apple Silicon: แอปพร้อม Node.js/npm แต่ **ไม่รวม MariaDB binary** เพราะ installer ของเดิมรองรับการดาวน์โหลดอัตโนมัติบน Windows/Linux x64 เท่านั้น ให้ติดตั้ง MariaDB ที่เข้ากันได้ผ่าน Homebrew หรือวิธีที่ผู้ใช้เลือก แล้วให้ JSampp ตรวจหา หรือ Settings → Choose MariaDB folder (เฉพาะเมื่อยังไม่มีฐานข้อมูล เพื่อหลีกเลี่ยงการเปลี่ยน binary โดยไม่ตรวจ migration)
- Linux x64: build script พยายามรวม MariaDB/Node จาก archive สำหรับ Linux; ไม่ได้ยืนยันว่าทำงานครบทุก distro
- Node.js project แบบ `auto` จะเลือก managed/bundled runtime ที่มีอยู่ล่าสุดตามตัวเลขเวอร์ชัน แล้ว fallback ไปที่ system; `system` ระบุให้ใช้ PATH ของระบบโดยตรง; exact version เลือกเฉพาะรุ่นนั้น
- Offline หมายถึงตัวติดตั้งและบริการที่รวมไว้ไม่ต้องดาวน์โหลดซ้ำ ไม่ได้หมายความว่าโปรเจกต์ npm ทุกตัวพร้อม dependencies แล้ว การติดตั้ง dependencies ของโปรเจกต์ใหม่ยังอาจต้องอินเทอร์เน็ตหรือ npm cache

## 4. ข้อมูลผู้ใช้และการอัปเกรด

ชื่อ product/appId เดิมถูกคงไว้เพื่อให้ settings เก่ายังเข้าถึงได้ ติดตั้งใหม่ใช้ `Documents/JSAdmin/htdocs` และ `Documents/JSAdmin/mariadb/data` ตามแนวทางเดิม ส่วน settings, Node runtime ที่ดาวน์โหลดภายหลัง, plugin และ local CA อยู่ใน Electron userData ซึ่งไม่ถูกเขียนทับโดยตัวติดตั้ง ข้อมูลเดิมที่กำหนด path ไว้แล้วจะไม่ย้ายอัตโนมัติ

- ก่อนอัปเกรด: Stop All, สำรองฐานข้อมูลแบบ logical dump, สำรอง htdocs, settings, CA และ plugin ที่ต้องใช้ อย่าอัปเกรดโดยทับ source folder ที่มี data จริง
- ถ้าเคยเก็บข้อมูลไว้ภายในโฟลเดอร์ตัวติดตั้งเก่า ให้ปิดโปรแกรมและคัดลอกไปยัง data folder ภายนอก **ก่อน** ถอน/ติดตั้งใหม่ แล้วปรับ `dataRoot` และ `root` ใน settings.json ให้ตรงตำแหน่งสำเนา (root ควรเป็น htdocs) ห้ามเปลี่ยน MariaDB version ย้อนหลังโดยไม่ตรวจความเข้ากันได้
- โปรแกรมปฏิเสธ data path ภายใน installation folder และ Web Root ที่ครอบคลุมฐานข้อมูลหรือ application settings; ไม่มีการลบข้อมูลโดยอัตโนมัติใน NSIS และไม่มีการเรียก --init ด้วยสิทธิ์ installer อีกต่อไป
- Settings → Open data folder เปิดตำแหน่งข้อมูลจริงได้
- Software Update: ตรวจ GitHub stable release ตอนเปิดแอปและด้วยปุ่ม Check for updates; เปิดหน้าดาวน์โหลดได้ แต่ยังไม่ดาวน์โหลด/ติดตั้งอัปเดตแบบ unattended ไม่มี automatic rollback หรือ migration wizard
- Repair ขั้นพื้นฐาน: สำรองข้อมูลก่อนและติดตั้งตัวติดตั้งเต็มรุ่นเดิมอีกครั้ง ข้อมูลแยกจาก app; ยังไม่มีระบบ repair แบบตรวจไฟล์ทีละรายการ

## 5. Signing และการเผยแพร่

Workflow เตรียมตัวแปร secret ให้ Windows: `WINDOWS_CSC_LINK`, `WINDOWS_CSC_KEY_PASSWORD`; macOS: `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` สำหรับ signing/notarization ของ electron-builder ต้องมี certificate และ Apple Developer credentials ที่ใช้งานได้จริง; ตัว online wrapper ที่สร้างภายหลังต้อง sign แยกก่อนเผยแพร่ และสร้าง SHA256SUMS ใหม่หลังลงลายเซ็น wrapper อย่า sign หรือเปลี่ยน offline installer หลังสร้าง wrapper เพราะ hash จะไม่ตรง

หากไม่มี certificate ให้ถือเป็น development/test build เท่านั้น Windows SmartScreen/macOS Gatekeeper อาจเตือน อย่าปิดระบบป้องกันของเครื่องเพื่อแจกจ่ายโปรแกรม ตรวจ license และข้อกำหนดการแจกจ่าย binary/ซอร์สของ Node.js, MariaDB และ dependencies ก่อนเผยแพร่สู่สาธารณะ

## 6. ตรวจสอบบนเครื่องจริง

`npm run test:packaged -- "path/to/JSampp executable"` เปิดโปรแกรมจริงด้วย temporary data (ไม่แตะ workspace ของผู้ใช้) ตรวจ renderer isolation, Portal และ bundled Node/npm; Full profile จะเริ่ม MariaDB บน port ทดสอบและทำ SELECT 1 ด้วย โปรแกรมทดสอบ source และ Windows offline/DMG ถูกผูกใน workflow แล้ว ต้องตรวจ online installer หลัง Release เป็น Public โดยรันบน Windows VM สะอาด ตรวจทั้ง successful install, download failure, checksum mismatch และ uninstall/reinstall โดยมี fixture data อย่าใช้ข้อมูลจริงทดสอบ

สิ่งที่ยังไม่ได้ยืนยันใน environment ที่สร้าง ZIP: npm ci/full build, การลงลายเซ็น, EXE/DMG จริง, online download จาก GitHub จริง, Node.js/MariaDB E2E จริง และการทดสอบ UI แบบ manual ทุกหน้าจอ มี workflow สำหรับทดสอบหลายส่วน แต่ workflow ยังไม่ได้รันใน repository ของคุณ
