# JSAMPP Panel

**2.6.5** · [คู่มือภาษาไทย](README.th.md) · [Downloads](https://github.com/Sarus1997/jsampp-panel/releases)

Run Node.js, PHP and Python websites on one computer. Each service has its own port, start button, stop button and startup preference. Use Project Portal to manage applications and DB Studio to work with MariaDB.

## What changed

- The Thai and English desktop interface now has macOS-style controls, light and dark themes and separate service indicators.
- PHP runs independently through CGI or Apache + CGI. A folder with an `index.php` entry point can open directly on the PHP port.
- Python runs WSGI applications and can start automatically when the panel opens.
- **Updates** now includes PHP and Python alongside MariaDB and Node.js. Windows x64 users can check versions, install a private runtime and update a running service from this window.
- The Windows offline build includes PHP. A fresh web root starts empty so demo files do not mix with your projects.

## Start from source

Use Node.js 22 and npm. Run these commands in the repository directory.

```sh
npm ci
npm start
```

On Windows you can also open `Start-JSAMPP.bat`. Select the web folder in the panel and use **Start** next to the service you need. Only run trusted code.

| Service | Default address | Entry point or purpose |
| --- | --- | --- |
| Node.js | [localhost:8080](http://localhost:8080/) | `htdocs/index.js` or Project Portal |
| PHP | [localhost:8082](http://localhost:8082/) | `htdocs/index.php` |
| Python | [localhost:8083](http://localhost:8083/) | `htdocs/python/app.py` |
| MariaDB | `127.0.0.1:3306` | Local SQL connections |
| DB Studio | [127.0.0.1:8081/jsadmin/](http://127.0.0.1:8081/jsadmin/) | Open from the panel to start MariaDB as needed |

The panel shows the actual ports. If another process owns a port, choose a free one before starting the service.

To launch a single service, use `npm run start:node`, `npm run start:php` or `npm run start:python`. These commands also work with an open panel. For normal launches, enable the services you want in **Settings**. On Windows you can also enable launch at sign-in. Stopping a service leaves its startup preference intact.

## Update PHP or Python

1. Open **Updates** and select **PHP** or **Python**.
2. Check the current and available versions. **Check for updates** refreshes the release information.
3. Select **Install & use**, **Update** or **Update & restart**. If the service is running, it briefly stops when the verified package is ready. Other services stay online.
4. Check the active version in the same tab and open your site.

The Windows x64 updater follows PHP 8.5 and Python 3.14 patch releases. It checks each ZIP against the publisher's SHA-256 and tests the extracted runtime before switching. Private copies live in the panel profile under `runtime/languages`. The system PATH and original installation stay unchanged. Review any custom PHP extensions or configuration before switching. Daily checks only notify you.

An explicit `JSAMPP_PHP_CGI` or `JSAMPP_PYTHON` path takes priority and disables managed installation for that language. Set these variables before launching the app. On other platforms provide PHP CGI and Python 3 locally.

## Try PHP and Python

Save this as `htdocs/test/index.php` and open [localhost:8082/test/](http://localhost:8082/test/).

```php
<?php echo 'PHP ' . PHP_VERSION;
```

For a multi-file PHP site, add `jsadmin.json` with `{"mode":"php"}` in its directory. On Windows, Apache + CGI requires an external Apache installation. Set `JSAMPP_HTTPD` to the full path of `httpd.exe` if needed.

Save this as `htdocs/python/app.py` and restart Python.

```python
def application(environ, start_response):
    start_response("200 OK", [("Content-Type", "text/plain")])
    return [b"Hello from JSAMPP"]
```

The WSGI callable can be named `application` or `app`. For third-party dependencies, point `JSAMPP_PYTHON` at the interpreter in your virtual environment. The panel installs the Windows embeddable distribution.

## Connect to MariaDB

Start MariaDB and create an application database and a dedicated user in DB Studio. Use the host and port shown in the panel. PHP can read `JSAMPP_DB_HOST` and `JSAMPP_DB_PORT` with `getenv()`. Keep credentials outside the web root and back up your data before changing database versions.

## Test and build

| Command | Purpose |
| --- | --- |
| `npm test` | Run the Node.js test suite |
| `npm run test:electron` | Exercise the panel with a temporary profile |
| `npm run setup` | Download MariaDB for local development |
| `npm run test:e2e` | Test local database integration with MariaDB installed |
| `npm run dist` | Build the Windows installer in `outputs/` |

Keep local sites, downloaded runtimes, credentials, logs and database files out of Git.
