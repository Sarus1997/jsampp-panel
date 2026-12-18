import fs from 'node:fs';

export default async function Files({ $_SERVER }) {
  const names = fs.readdirSync(__dirname);
  return (
    <>
      <meta charSet="utf-8" />
      <h1>ไฟล์ใน htdocs</h1>
      <p>ขอด้วยเมธอด {$_SERVER.method}</p>
      <ul>{names.map((n) => <li><a href={'/' + n}>{n}</a></li>)}</ul>
    </>
  );
}
