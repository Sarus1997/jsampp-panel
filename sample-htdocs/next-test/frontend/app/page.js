'use client';
import { useEffect, useState } from 'react';

const API = '/next-test/api/todos';

export default function Page() {
  const [items, setItems] = useState([]);
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('กำลังเชื่อมต่อ…');

  async function load(options) {
    try {
      let res = await fetch(API, options);
      let data = await res.json();
      if (res.ok && options) { res = await fetch(API); data = await res.json(); }
      if (!res.ok) throw new Error(data.error);
      setItems(data);
      setStatus('เชื่อมต่อ backend และ MariaDB ได้');
    } catch (e) { setStatus('ผิดพลาด: ' + e.message); }
  }
  useEffect(() => { load(); }, []);

  function add(e) {
    e.preventDefault();
    load({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
    setTitle('');
  }

  return (
    <main>
      <h1>ทดสอบ Next.js + JSampp</h1>
      <p>{status}</p>
      <form onSubmit={add}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="พิมพ์ข้อความ" />
        <button>เพิ่ม</button>
      </form>
      <ul>{items.map((t) => <li key={t.id}>{t.title}</li>)}</ul>
    </main>
  );
}
