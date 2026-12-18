import { greet, products, Product } from './lib/util';

const Row = ({ item }: { item: Product }) => (
  <li>{item.name} — {item.price} บาท</li>
);

export default function Page({ $_GET }: { $_GET: Record<string, string> }) {
  return (
    <html lang="th">
      <head><meta charSet="utf-8" /><title>TSX</title></head>
      <body style={{ fontFamily: 'system-ui', maxWidth: 640, margin: '40px auto' }}>
        <h1>{greet($_GET.name)}</h1>
        <ul>{products.map((p) => <Row item={p} />)}</ul>
        <p><a href="/">กลับหน้าแรก</a></p>
      </body>
    </html>
  );
}
