# Next.js + MariaDB sample

1. Start MariaDB from JSampp Panel. Open Project Portal.
2. On `next-test`, click **สร้าง DB** to create a scoped database and user. The backend service gets DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD in its environment. If you use an existing database, fill these values in Project Settings instead. Do not use root in this sample.
3. Choose Node 22+ in each service's runtime settings (install a compatible LTS through Workspace Tools if needed). Click Start and confirm trust. npm installs dependencies when node_modules is absent.
4. Open the URL shown by Portal, normally `http://localhost:8080/next-test/`. Adding a todo calls `/next-test/api/todos`, which the gateway sends to backend `/api/todos`. The backend creates its own table inside the pre-provisioned database.
5. Stop the project in Portal. Start again to check persistence.

The sample's frontend basePath is `/next-test`; keep the folder name and path mount, or adjust `frontend/next.config.mjs` and the API URL if renaming. Existing lockfiles/dependency versions are retained. Internet or an npm cache is needed for first install. For a test with a disposable real MariaDB, see `npm run test:e2e` and the v2.4 guide.
