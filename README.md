**2.6.0** · [Windows build and runtime management guide (ไทย)](START-HERE.th.md) · Run `npm ci` then `npm run dist` on Windows x64. See Updates → Node.js for project defaults and downloads.

**Host multiple websites on this PC** in Project Portal. For each production Node project or static site, choose Share website, an IPv4 address and a unique port. Pause and resume access per site or as a group. A group resume preserves individual pauses. Stop sharing to close the site's listener and temporary public link. Sharing starts off each time you launch JSAMPP. [Network setup and limitations (ไทย)](README.th.md)

> **v2.5.3 Project Portal:** [Next.js startup diagnostic and retry improvements](HOTFIX-2.5.3.th.md)

> **v2.5.2 DB Studio:** [Light/Dark, motion, stability and SQL pagination](UPGRADE-2.5.2.th.md)

> **v2.5.1 Hotfix:** แก้ปุ่ม Start/Stop เว็บเซิร์ฟเวอร์ค้าง — [วิธีอัปเกรดโดยไม่ทับข้อมูล](HOTFIX-2.5.1.th.md)

> **v2.5.3 Distribution:** ดู [คู่มือ Packaging และ GitHub Releases](RELEASE-2.5.th.md) สำหรับคำสั่ง build ใหม่, online installer, ข้อมูลผู้ใช้ และข้อจำกัดก่อนเผยแพร่

# JSAMPP — Node.js, PHP, MariaDB and DB Studio

**English** | [ภาษาไทย](README.th.md) | [2.3.0 upgrade and Project Portal guide (ไทย)](UPGRADE-2.3.th.md)

**2.4.0:** [Workspace Tools upgrade guide (ไทย)](UPGRADE-2.4.th.md) — Node.js runtime manager, database backup schedules, local HTTPS, declarative plugins, scoped database provisioning and cross-platform test workflows.

**2.3.0:** Open Project Portal from the desktop panel to discover and manage npm projects. DB Studio and the authenticated portal are served on a separate loopback control server (default `127.0.0.1:8081`). The legacy `/jsadmin/` URL redirects. See the upgrade guide for compatibility and migration details.

A local development stack. It is not meant for production or public hosting.

| Component | What it does |
|---|---|
| JS web server | Runs `.js .jhtml .mjs .ts .jsx .tsx` files in `htdocs` on every request, like PHP |
| MariaDB | A real, portable SQL server |
| PHP Server | Serves PHP projects on a separate port using PHP CGI or Apache + CGI on Windows |
| DB Admin | Opens DB Studio on the local control port, normally `http://127.0.0.1:8081/jsadmin/` |

## Quick start

[PHP setup and demo](#run-a-php-project) · [Apache on Windows](#choose-apache-on-windows) · [PHP and MariaDB](#connect-a-php-site-to-mariadb) · [PHP troubleshooting](#troubleshoot-php)

1. Install Node.js 18+.
2. Double-click `Start-JSAMPP.bat` (Windows), `Start-JSAMPP.command` (macOS) or run `./start-JSAMPP.sh` (Linux). Or run `npm install` then `npm start`.
3. Click **Install MariaDB** in the app (one-time download), or run `npm run setup` beforehand.
4. Choose a service below. For database management alone, start MariaDB and click **Open DB Admin**.

Windows extras: `Start-JSAMPP-Hidden.vbs` starts without a console window, and `Create-Desktop-Shortcut.bat` adds a desktop icon.

## Choose a server

| Panel action | Default address | What runs |
|---|---|---|
| **Node.js only** | `http://localhost:8080/` | The main server with PHP projects disabled |
| **Start** on Node.js + PHP | `http://localhost:8080/` | Node.js and PHP projects in separate folders |
| **Start** on PHP Server | `http://localhost:8082/` | A list of PHP projects on an independent listener |
| **Start** on MariaDB | `127.0.0.1:3306` | The database service |

Stop the main server before switching its mode. The separate PHP server can run alongside either mode. Use different ports for each service. If a web server is running, **Open DB Admin** starts the installed MariaDB service when needed. Opening a PHP project directly does not start MariaDB.

## Run a PHP project

For a quick check, start **PHP Server** and open [the PHP demo](http://localhost:8082/php-demo/). It shows the PHP version and whether PDO MySQL is loaded. If the demo is missing, copy [sample-htdocs/php-demo](sample-htdocs/php-demo) into the web folder shown in the panel. The demo works without MariaDB.

### Set up PHP CGI

If the demo works, skip installation. On Windows, open PowerShell in the repository and run the following command with the folder containing an extracted PHP distribution.

```powershell
node scripts/setup-php.js "D:\path\to\php"
```

The [setup script](scripts/setup-php.js) creates `runtime/php/` with PHP CLI, PHP CGI, extensions, a CA bundle and a new `php.ini`. It stops if that destination already exists. To check an existing installation, run these commands from the repository.

```powershell
.\runtime\php\php-cgi.exe -v
.\runtime\php\php.exe -c .\runtime\php\php.ini -m | Select-String 'pdo_mysql|mysqli|curl|mbstring'
```

To use another installation, set `JSAMPP_PHP_CGI` to the full path of the CGI executable before starting the panel. On macOS and Linux, JSAMPP also searches for `php-cgi` on `PATH`. The server uses a sibling `php.ini` when present. After moving the generated Windows runtime, update `extension_dir`, `curl.cainfo` and `openssl.cafile` in that file.

### Create a site

Create a folder under the web root selected in the panel. Use one folder per site and keep Node project descriptors in a separate folder.

```text
htdocs/
└── my-site/
    ├── jsadmin.json
    └── index.php
```

Save this as `htdocs/my-site/jsadmin.json` to enable PHP for the folder.

```json
{ "mode": "php" }
```

Save this as `htdocs/my-site/index.php`.

```php
<?php
header('Content-Type: text/plain; charset=utf-8');
echo 'PHP ', PHP_VERSION, PHP_EOL;
echo 'PDO MySQL: ', extension_loaded('pdo_mysql') ? 'enabled' : 'disabled';
```

| Service | Address with default ports |
|---|---|
| PHP Server | [Browse PHP sites](http://localhost:8082/) or [open my-site](http://localhost:8082/my-site/) |
| Node.js + PHP | [Open my-site on the main server](http://localhost:8080/my-site/) |
| Node.js only | PHP projects return 404 on the main port. You can still run PHP Server separately. |

Use the ports shown in your panel if you changed them. PHP projects serve JavaScript files as browser assets. Only run trusted PHP code because it executes with your OS account's permissions.

### Choose Apache on Windows

Stop **PHP Server**, select **Apache + CGI**, then click **Start**. JSAMPP looks for `C:\xampp\apache\bin\httpd.exe`. For another installation, launch the panel from the same PowerShell session where you set the path.

```powershell
$env:JSAMPP_HTTPD = 'D:\Apache24\bin\httpd.exe'
npm start
```

JSAMPP starts a separate local Apache process with temporary configuration and forwards requests to its PHP CGI server. Both engines require PHP CGI. Apache mode does not load XAMPP's virtual hosts, `mod_php` or project `.htaccess` rules. Check projects that rely on URL rewriting or access restrictions before using them.

### Connect a PHP site to MariaDB

1. Start MariaDB in the panel. Opening a PHP URL alone does not start the database.
2. Open **DB Admin**, create a database for the site and import its SQL export. Apply the project's migrations in order. Copying a folder from XAMPP leaves the database and external configuration files behind.
3. Create a database user with the permissions the site needs. Keep credentials outside the web root and exclude private configuration files from version control. The website login, DB Studio login and MariaDB account are separate.
4. Update your app's connection settings. For example, if the database is named `my_site`, use the following PDO connection in a file under `htdocs/my-site/`. The private file at `private/my-site.php` next to `htdocs/` must return a PHP array with `user` and `password` keys. Adjust the port if MariaDB uses a different one.

```php
<?php
$config = require dirname(__DIR__, 2) . '/private/my-site.php';
$pdo = new PDO(
    'mysql:host=127.0.0.1;port=3306;dbname=my_site;charset=utf8mb4',
    $config['user'],
    $config['password'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
);
```

### Troubleshoot PHP

| Symptom | Check |
|---|---|
| PHP Server is unavailable | Verify the path to `php-cgi` and restart the panel after changing environment variables. |
| The project is missing or returns 404 | Check the selected web folder, `jsadmin.json`, `index.php` and the server mode. Try the site URL with a trailing slash. |
| Apache fails to start | Check the executable path, the selected port and the panel log. Try **PHP CGI** to test the site independently of Apache. |
| PDO reports “could not find driver” | Confirm that the demo reports PDO MySQL as enabled. Check the CGI runtime's `php.ini` and extension directory. |
| The database connection fails | Verify the MariaDB port, database name and application user's grants. Check for hard-coded paths to the old XAMPP configuration. |
| Uploads fail or PHP returns 502/504 | Check the panel log and `php.ini`. The CGI bridge limits request bodies to 16 MiB, output to 32 MiB and execution to 30 seconds. PHP settings may impose lower limits. |

## Where your projects live
**Data location:** when run from the program folder (`Start-JSAMPP.bat` or `npm start`), `htdocs/` and `mariadb/` live inside it, and JSAMPP leaves existing data in place. Check the selected web folder before copying projects. Setup.exe installs keep using `Documents/JSAdmin`.

Setup.exe installs: `Documents/JSAdmin/htdocs/` (with OneDrive it may be under `OneDrive/Documents`). The folder and sample files are created by the Windows installer and on app start. A folder that already has files is left untouched. Use **Change folder** in the app to use another location.

Managed npm/static projects use the Project Portal, usually with their own `.localhost` hostname; legacy JSAMPP scripts keep the previous path routing. An optional `jsadmin.json` in it changes how it is served:

| `jsadmin.json` | Behaviour |
|---|---|
| none | Scripts run on each request |
| `{ "mode": "php" }` | Runs PHP files through CGI. See [Run a PHP project](#run-a-php-project). |
| `{ "mode": "static" }` | Files are served as is; `/about` opens `about.html` |
| `{ "mode": "static", "spa": true }` | Unknown routes return `index.html` (React, Vue, Svelte) |
| `{ "proxy": "http://localhost:3000" }` | Forwards to your own server, including WebSocket/HMR. Add `"keepPrefix": true` to keep the folder name in the path |

## Scripting
`echo`, `$_GET`, `$_POST`, `$_SERVER`, `header()`, `status()` and `mariadb` are available. `.ts/.tsx/.jsx/.mjs` files can `export default async ({ mariadb }) => ...`. JSX renders to an HTML string (it is not React).

```js
const shop = mariadb.use('shop');
const rows = await shop.query('SELECT * FROM products WHERE price > ?', [20]);
```
Always use `?` placeholders. See `sample-htdocs/` for examples; `sample-htdocs/shop/` shows how to keep logic in `lib/` so it also runs outside JSAMPP.

## DB Admin
- **Server:** databases, users and privileges, running processes, variables.
- **Database:** search all tables, ER diagram, views, routines, triggers, events, import and export (SQL, CSV, JSON, XML, gzip).
- **Table:** browse and edit rows, BLOB upload, CSV import, columns, indexes, foreign keys, maintenance.
- **Sidebar** · Hide or resize it, double-click the divider to reset its width, or right-click a database or table to add a favorite and open related tools.
- **SQL editor** · Open multiple queries with **+ SQL**. Drafts are scoped to the user, database and table in the current browser tab. Reload and reopen SQL to resume. Signing out clears these drafts. Save important queries separately.
- **Query tools** · History, bookmarks, autocomplete, formatting and EXPLAIN.

First login is `root` / `root`; you must then set a new password (8+ characters). The ER diagram is view-only.

## MariaDB
- Listens on `127.0.0.1:3306` (port adjustable). The root password is random; copy it from the app for HeidiSQL or DBeaver.
- Data is in `mariadb/data`. To back up, export from DB Admin, or stop MariaDB and copy the folder.
- In-app updates install the new version beside the old one, back up data before a series upgrade, and roll back if it fails to start.
- Automatic install supports Windows x64 and Linux x64. Elsewhere, install MariaDB yourself and set `"mariadbBasedir"` in `settings.json`.

## Memory (RAM)
Close the app, then edit `"memoryProfile"` in `settings.json` (Windows: `%APPDATA%\JSAMPP Panel\`).

| Value | Buffer pool | Max connections |
|---|---|---|
| `low` | 64 MB | 20 |
| `normal` | 128 MB | 60 |
| `high` | 512 MB | 150 |

The default, `auto`, picks `low` below 6 GB of system RAM and `normal` otherwise. The web server caps POST bodies at 10 MB and its compiled-code cache at 200 files.

## Security
The web server and MariaDB listen on localhost only, and requests with a non-local Host name are rejected. Scripts in `htdocs` have full access to your files and database, so run only code you trust. Details: [SECURITY.md](SECURITY.md) (Thai).

## Building installers
`npm run setup` (optional, bundles MariaDB), then `npm run dist` (Windows), `npm run dist:mac` or `npm run dist:linux`. Output goes to `dist/`.

## Troubleshooting
- **Electron failed to install correctly:** delete `node_modules/electron`, then run `npm install electron --foreground-scripts`.
- **Port 3306 in use** (MySQL): change the MariaDB port in the app.
- **PHP site returns 404** — Check the selected web folder, the PHP mode file and the port. Node.js only disables PHP on the main port.
- **Database connection failed** — Check that MariaDB is running and the app uses the correct database, port and grants. DB Studio, MariaDB and the application's login form use separate credentials.

## Themes
Eight themes and three animation levels, under Settings. To edit colours, change `SKINS` in `scripts/gen-themes.js` and run `npm run themes`.
