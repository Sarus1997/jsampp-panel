export const greet = (name: string = 'โลก'): string => `สวัสดี ${name}`;
export interface Product { id: number; name: string; price: number }
export const products: Product[] = [
  { id: 1, name: 'กาแฟ', price: 55 },
  { id: 2, name: 'ชาเย็น', price: 45 },
];
