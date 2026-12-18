header('Content-Type', 'application/json; charset=utf-8');
echo(JSON.stringify({ ok: true, time: new Date().toISOString(), query: $_GET }));
