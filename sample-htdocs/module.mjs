import os from 'node:os';
import { greet } from './lib/util.ts';

export default function ({ echo, $_GET }) {
  echo('<meta charset="utf-8">');
  echo(`<h1>${greet($_GET.name)}</h1><p>ระบบปฏิบัติการ: ${os.platform()}</p>`);
}
