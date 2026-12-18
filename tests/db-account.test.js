'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { handleAdmin, clearSessions } = require('../lib/admin-api');

test('DB Studio account edits persist independently of MariaDB', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-account-'));
  const server = http.createServer((req, res) => handleAdmin({
    req, res, url: new URL(req.url, origin), maria: { dataRoot: root },
    adminDir: path.join(root, 'admin'),
  }));
  t.after(() => {
    server.close();
    server.closeAllConnections();
    clearSessions();
    fs.rmSync(root, {recursive:true, force:true});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const request = (route, body, cookie = '') => fetch(origin + '/jsadmin/api/auth/' + route, {
    method: body ? 'POST' : 'GET',
    headers: { origin, cookie, 'x-jsadmin': '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const login = async (username, password) => {
    const res = await request('login', {username, password});
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };
  const first = await login('root', 'root');
  const edit = (currentPassword, username, newPassword) =>
    request('password', {currentPassword, username, newPassword}, first);
  const password = 'Demo-account-843!';
  assert.equal((await edit('root', 'demo', '')).status, 400);
  assert.equal((await edit('root', 'demo', password)).status, 200);
  const other = await login('demo', password);
  assert.equal((await edit('incorrect', 'owner', '')).status, 400);
  assert.equal((await edit(password, '  ', '')).status, 400);
  assert.equal((await edit(password, 'owner', '')).status, 200);
  assert.equal((await (await request('status', undefined, other)).json()).authenticated, false);
  assert.equal((await (await request('status', undefined, first)).json()).username, 'owner');
  assert.equal((await edit(password, undefined, password + '2')).status, 200);
  clearSessions();
  await login('owner', password + '2');
  assert.equal(fs.readFileSync(path.join(root, 'admin-auth.json'), 'utf8').includes(password), false);
});
