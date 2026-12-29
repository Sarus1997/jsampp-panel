const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createJsServer } = require('../server-core');
const { findCgi } = require('../lib/php');
const { Projects } = require('../lib/projects');

test('managed Node projects can launch the local PHP CLI', {
  skip: process.platform !== 'win32' || !findCgi() || !fs.existsSync(path.join(path.dirname(findCgi()), 'php.exe')),
}, () => {
  const root = __dirname;
  const projects = new Projects({root, port:8080});
  const {env, cwd} = projects.runtimeFor({dir:root}, {dir:'.', env:{}, port:9000});
  const result = require('node:child_process').execFileSync(process.execPath,
    ['-e', 'process.stdout.write(require("child_process").execFileSync("php.exe", ["-r", "echo PHP_BINARY;"]))'],
    {cwd,env,windowsHide:true,encoding:'utf8'});
  assert.equal(result.toLowerCase(), path.join(path.dirname(findCgi()), 'php.exe').toLowerCase());
});

async function freePort() {
  const probe = require('node:net').createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  return port;
}

test('PHP is opt-in and accepts forms', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'jsampp-php-ทดสอบ '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'site'));
  fs.writeFileSync(path.join(root, 'site/jsadmin.json'), '{"mode":"php"}');
  fs.writeFileSync(path.join(root, 'site/index.php'), '<?php http_response_code(201); setcookie("a","1"); setcookie("b","2"); echo $_GET["q"], $_POST["name"];');
  fs.writeFileSync(path.join(root, 'private.php'), '<?php echo "secret";');
  const port = await freePort();
  const server = createJsServer({ root, port, log: console.log });
  await server.start();
  t.after(() => server.stop());
  const base = 'http://localhost:' + port;
  assert.equal((await fetch(base + '/private.php')).status, 404);
  const redirect = await fetch(base + '/site?q=x', {redirect:'manual'});
  assert.equal(redirect.status,307);
  assert.equal(redirect.headers.get('location'),'/site/?q=x');
  fs.writeFileSync(path.join(root,'site/config.secrets.php.lock'),'private');
  assert.equal((await fetch(base + '/site/config.secrets.php.lock')).status,404);
  if (!findCgi()) return t.diagnostic('php-cgi missing, skipping form');
  const res = await fetch(base + '/site/?q=hello', {method:'POST', body:new URLSearchParams({name:'ไทย'})});
  assert.equal(res.status, 201);
  assert.equal(await res.text(), 'helloไทย');
  assert.equal(res.headers.getSetCookie().length, 2);
});

test('PHP and Node run together and stop independently', {skip: !findCgi()}, async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'jsampp-both-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'shop'));
  fs.writeFileSync(path.join(root, 'shop/jsadmin.json'), '{"mode":"php"}');
  fs.writeFileSync(path.join(root, 'shop/index.php'), '<?php echo "PHP/", $_SERVER["SERVER_PORT"];');
  fs.writeFileSync(path.join(root, 'shop/client.js'), 'alert(1)');
  fs.writeFileSync(path.join(root, 'node.js'), 'echo("Node/", process.versions.node)');
  const port = await freePort();
  const web = createJsServer({ root, port });
  await web.start();
  t.after(() => web.stop());
  const phpPort = await freePort();
  const php = createJsServer({ root, port:phpPort, phpOnly:true });
  await php.start();
  t.after(() => php.stop());
  const read = async (p, url) => {
    const result = await fetch('http://localhost:' + p + url);
    assert.equal(result.status, 200);
    return result.text();
  };
  const results = await Promise.all([read(port,'/node.js'),read(port,'/shop/'),read(phpPort,'/shop/')]);
  assert.deepEqual(results,['Node/' + process.versions.node, 'PHP/' + port, 'PHP/' + phpPort]);
  assert.match(await read(phpPort,'/'), /href="\/shop\/"/);
  assert.equal(await read(phpPort,'/shop/client.js'), 'alert(1)');
  assert.equal((await fetch('http://localhost:' + phpPort + '/node.js')).status, 404);
  await web.stop();
  assert.equal(await read(phpPort,'/shop/'), 'PHP/' + phpPort);
});

test('Node only, PHP and standalone DB Studio have independent routes', async t => {
  const {createControlServer} = require('../lib/control-server');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'jsampp-node-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'shop'));
  fs.writeFileSync(path.join(root,'shop/jsadmin.json'),'{"mode":"php"}');
  fs.writeFileSync(path.join(root,'shop/index.php'),'<?php echo 123;');
  fs.writeFileSync(path.join(root,'hello.js'),'echo("node ok")');
  const ctrl = createControlServer({port:await freePort(),log(){},handleAdmin:({res})=>res.end('studio')});
  await ctrl.start();
  t.after(()=>ctrl.stop());
  assert.equal(await (await fetch(ctrl.adminUrl)).text(),'studio');
  assert.equal((await fetch(ctrl.url)).status,404);
  ctrl.setPortal({});
  assert.equal((await fetch(ctrl.url)).status,200);
  for (const mode of [{nodeOnly:true},{phpOnly:true}]) {
    const port=await freePort();
    const api=createJsServer({root,port,...mode,adminUrl:ctrl.adminUrl});
    await api.start();
    try {
      const url='http://localhost:'+port;
      assert.equal(await (await fetch(url+'/jsadmin/')).text(),'studio');
      if(mode.nodeOnly){
        assert.equal(await (await fetch(url+'/hello.js')).text(),'node ok');
        assert.equal((await fetch(url+'/shop/')).status,404);
        assert.equal((await fetch(url+'/shop/index.php')).status,404);
      }
    } finally { await api.stop(); }
    ctrl.setPortal(null);
    assert.equal(await (await fetch(ctrl.adminUrl)).text(),'studio');
  }
});

test('dedicated PHP root runs only index.php, reads live DB port and respects explicit config', { skip: !findCgi() }, async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'jsampp-root-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(path.join(root,'index.php'), '<?php echo getenv("JSAMPP_DB_HOST"),":",getenv("JSAMPP_DB_PORT"),"/",$_GET["q"] ?? "";');
  fs.writeFileSync(path.join(root,'other.php'), '<?php echo "unconfigured";');
  fs.writeFileSync(path.join(root,'index.js'), 'echo("node only")');
  let dbPort = 3307;
  const phpPort = await freePort();
  const php = createJsServer({root, port:phpPort, phpOnly:true, mariadb:{ info:()=>({port:dbPort}) }});
  await php.start();
  t.after(()=>php.stop());
  const webPort = await freePort();
  const node = createJsServer({root, port:webPort, nodeOnly:true});
  await node.start();
  t.after(()=>node.stop());
  const base = 'http://localhost:' + phpPort;
  const web = 'http://localhost:' + webPort;
  assert.equal(await (await fetch(base + '/?q=ok')).text(), '127.0.0.1:3307/ok');
  dbPort = 3308;
  assert.equal(await (await fetch(base + '/index.php')).text(), '127.0.0.1:3308/');
  for (const name of ['/index.js','/other.php']) assert.equal((await fetch(base+name)).status,404);
  assert.equal(await (await fetch(web)).text(),'node only');
  assert.equal((await fetch(web+'/index.php')).status,404);
  assert.equal((await fetch(web+'/%zz')).status,400);
  fs.unlinkSync(path.join(root,'index.js'));
  assert.match(await (await fetch(web)).text(),/Node\.js/);
  fs.writeFileSync(path.join(root,'jsadmin.json'),'{"mode":"static"}');
  assert.equal((await fetch(base+'/index.php')).status,404);
  await php.stop();
  assert.equal((await fetch(web+'/index.php')).status,404);
});

test('MariaDB offers a free port without modifying settings or starting a second server', async t=>{
  const {MariaDb} = require('../lib/mariadb');
  const server = require('node:net').createServer(s=>s.destroy());
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  const current = server.address().port;
  const db = new MariaDb({settings:{mariadbPort:current},dataRoot:__dirname,log(){}});
  db.installed = ()=>true;
  const suggested = await db.suggestPort([3307,3308]);
  assert.ok(suggested >= 3309 && suggested <= 3326);
  assert.equal(db.port, current);
  await assert.rejects(db.start(),/ถูกใช้งาน/);
  assert.equal(db.proc,null);
  assert.equal(db.starting,false);
});

const {findApache,apacheProxy}=require('../lib/apache');
test('Apache frontend preserves PHP port and DB Studio redirect', {skip:!findApache()||!findCgi()},async t=>{
  const port=await freePort();
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'jsampp-apache-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'jsadmin.json'),'{"mode":"php"}');
  fs.writeFileSync(path.join(root,'index.php'),'<?php echo $_SERVER["SERVER_PORT"],":",$_POST["check"];');
  const adminUrl='http://127.0.0.1:8081/jsadmin/';
  const backend=createJsServer({port,listenPort:0,root,phpOnly:true,adminUrl});
  const apache=apacheProxy(backend,port,assert.fail);
  t.after(()=>apache.stop());
  await apache.start();
  const base='http://localhost:'+port;
  const res=await fetch(base+'/',{method:'POST',body:new URLSearchParams({check:'ok'})});
  assert.equal(await res.text(),port+':ok');
  assert.equal((await fetch(base+'/jsadmin/',{redirect:'manual'})).headers.get('location'),adminUrl);
  await apache.stop();
  assert.equal(backend.boundPort,undefined);
});
