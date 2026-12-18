import { LENGTH_DEFAULTS, TYPE_RE } from './constants.js';

export const qi = (s) => '`' + String(s).replace(/`/g, '``') + '`';

export const strLit = (v) => "'" + String(v)
  .replace(/\\/g, '\\\\')
  .replace(/\0/g, '\\0')
  .replace(/\n/g, '\\n')
  .replace(/\r/g, '\\r')
  .replace(/'/g, "''") + "'";

export const sqlVal = (v) => (
  v === null || typeof v === 'object' ? 'NULL'
    : typeof v === 'number' ? String(v)
      : strLit(v)
);

export const sqlLit = (v) => (
  /^-?\d+(\.\d+)?$/.test(v) || /^(NULL|CURRENT_TIMESTAMP(\(\))?)$/i.test(v) ? v : strLit(v)
);

export const defLit = (v) => (
  /^'.*'$/s.test(v) || /^-?\d+(\.\d+)?$/.test(v) || /^NULL$/i.test(v) || /^\w+\(.*\)$/.test(v) || /^CURRENT_TIMESTAMP(\(\d*\))?$/i.test(v)
    ? v
    : strLit(v)
);

export function parseCsv(text, delim) {
  const rows = [];
  let row = [], f = '', q = false;
  text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { f += '"'; i++; }
        else q = false;
      } else f += ch;
    } else if (ch === '"' && f === '') {
      q = true;
    } else if (ch === delim) {
      row.push(f); f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else {
      f += ch;
    }
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

export const csvCell = (v) => {
  const s = v === null ? '' : typeof v === 'object' ? '[BLOB]' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export const toCsv = (cols, rows) => '\ufeff' + [cols, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

export const toSqlInserts = (table, cols, rows) => (
  rows.map((r) => `INSERT INTO ${qi(table)} (${cols.map(qi).join(', ')}) VALUES (${r.map(sqlVal).join(', ')});`).join('\n') + '\n'
);

export const toSqlUpdates = (table, cols, rows, keyCols = []) => {
  const kc = keyCols.length ? keyCols : [cols[0]];
  return rows.map((r) => {
    const set = cols.filter((c) => !kc.includes(c)).map((c) => `${qi(c)} = ${sqlVal(r[cols.indexOf(c)])}`).join(', ');
    const whr = kc.map((c) => {
      const v = r[cols.indexOf(c)];
      return v === null ? `${qi(c)} IS NULL` : `${qi(c)} = ${sqlVal(v)}`;
    }).join(' AND ');
    return `UPDATE ${qi(table)} SET ${set || `${qi(cols[0])}=${sqlVal(r[0])}`} WHERE ${whr};`;
  }).join('\n') + '\n';
};

export const toMarkdown = (cols, rows) => {
  const esc = (v) => (v === null ? '*NULL*' : typeof v === 'object' ? '`[BLOB]`' : String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '));
  return [
    '| ' + cols.map(esc).join(' | ') + ' |',
    '| ' + cols.map(() => '---').join(' | ') + ' |',
    ...rows.map((r) => '| ' + r.map(esc).join(' | ') + ' |'),
  ].join('\n') + '\n';
};

export const toPhpArray = (table, cols, rows) => {
  const phpVal = (v) => (
    v === null ? 'null'
      : typeof v === 'number' ? String(v)
        : typeof v === 'object' ? "'[BLOB]'"
          : "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"
  );
  const body = rows.map((r) => '  [\n' + cols.map((c, i) => `    ${phpVal(c)} => ${phpVal(r[i])}`).join(',\n') + '\n  ]').join(',\n');
  return `<?php\n// Table: ${table}\n$${table.replace(/\W+/g, '_')} = [\n${body}\n];\n`;
};

export const toHtmlTable = (table, cols, rows) => {
  const esc = (v) => String(v === null ? 'NULL' : typeof v === 'object' ? '[BLOB]' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html><meta charset="utf-8"><title>${esc(table)}</title>\n<table border="1" cellspacing="0" cellpadding="6">\n<thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>\n<tbody>\n${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('\n')}\n</tbody></table>\n`;
};

export const toYaml = (cols, rows) => rows.map((r) => '- ' + cols.map((c, i) => {
  const v = r[i];
  const val = v === null ? 'null' : typeof v === 'number' ? v : typeof v === 'object' ? '"[BLOB]"' : JSON.stringify(String(v));
  return `${c}: ${val}`;
}).join('\n  ')).join('\n') + '\n';

export async function fileToBase64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function fileToHex(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let hex = '';
  for (let i = 0; i < buf.length; i++) hex += buf[i].toString(16).padStart(2, '0');
  return hex;
}

export function splitSqlStatements(sql) {
  if (!/^\s*DELIMITER\s+/im.test(sql)) return [sql];
  const lines = sql.split(/\r?\n/);
  const stmts = [];
  let delim = ';', buf = '';
  for (const line of lines) {
    const m = /^\s*DELIMITER\s+(\S+)\s*$/i.exec(line);
    if (m) {
      if (buf.trim()) { stmts.push(buf.trim()); buf = ''; }
      delim = m[1];
      continue;
    }
    buf += line + '\n';
    const trimmed = buf.trimEnd();
    if (trimmed.endsWith(delim)) {
      const s = trimmed.slice(0, -delim.length).trim();
      if (s) stmts.push(s);
      buf = '';
    }
  }
  if (buf.trim()) stmts.push(buf.trim());
  return stmts;
}

export function formatSqlText(sql) {
  const tokRe = /('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`]|``)*`|--[^\n]*|\/\*[\s\S]*?\*\/|\s+|\b(?:LEFT\s+JOIN|RIGHT\s+JOIN|INNER\s+JOIN|CROSS\s+JOIN|FULL\s+JOIN|GROUP\s+BY|ORDER\s+BY|SELECT|FROM|WHERE|JOIN|ON|HAVING|LIMIT|OFFSET|VALUES|SET|UNION|AND|OR)\b)/gi;
  let out = '';
  let lastIdx = 0;
  let m;
  while ((m = tokRe.exec(sql)) !== null) {
    if (m.index > lastIdx) out += sql.slice(lastIdx, m.index);
    const tok = m[0];
    if (/^\s+$/.test(tok)) {
      if (out && !out.endsWith('\n') && !out.endsWith(' ')) out += ' ';
    } else if (/^['"`-]|^\/\*/.test(tok)) {
      out += tok;
    } else {
      const norm = tok.replace(/\s+/g, ' ').toUpperCase();
      if (norm === 'AND' || norm === 'OR') out = out.trimEnd() + `\n  ${norm}`;
      else out = (out ? out.trimEnd() + '\n' : '') + norm;
    }
    lastIdx = tokRe.lastIndex;
  }
  if (lastIdx < sql.length) out += sql.slice(lastIdx);
  return out.replace(/^\n+/, '').trim();
}

export function buildTypeExpr(type, len, attr) {
  let tp = type.trim();
  if (len && len.trim()) tp += `(${len.trim()})`;
  else if (/^(VARCHAR|CHAR|VARBINARY)$/i.test(tp) && !/\(/.test(tp)) tp += `(${LENGTH_DEFAULTS[tp.toUpperCase()] || 255})`;
  if (attr && /^(UNSIGNED|ZEROFILL|UNSIGNED ZEROFILL|BINARY)$/i.test(attr)) tp += ' ' + attr;
  return tp;
}

export function buildCreate(tname, rows, engine, collation, comment) {
  const pks = rows.filter((r) => r.index === 'PRIMARY' || r.pk);
  const uniques = rows.filter((r) => r.index === 'UNIQUE');
  const indexes = rows.filter((r) => r.index === 'INDEX');
  const fulltexts = rows.filter((r) => r.index === 'FULLTEXT');
  const defs = rows.map((r) => {
    const typeExpr = r.fullType || buildTypeExpr(r.type, r.len, r.attr);
    let s = `${qi(r.name.trim())} ${typeExpr}`;
    if (r.collation) s += ` CHARACTER SET ${r.collation.split('_')[0]} COLLATE ${r.collation}`;
    if (r.nn || r.index === 'PRIMARY' || r.pk) s += ' NOT NULL';
    if (r.ai) s += ' AUTO_INCREMENT';
    if (!r.ai) {
      if (r.defMode === 'NULL' && !r.nn) s += ' DEFAULT NULL';
      else if (r.defMode === 'CURRENT_TIMESTAMP') s += ' DEFAULT CURRENT_TIMESTAMP';
      else if (r.defMode === 'USER') s += ' DEFAULT ' + sqlLit(r.def);
      else if (!r.defMode && r.def !== '') s += ' DEFAULT ' + sqlLit(r.def);
    }
    if (r.attr === 'ON UPDATE CURRENT_TIMESTAMP') s += ' ON UPDATE CURRENT_TIMESTAMP';
    if (r.comment) s += ` COMMENT ${strLit(r.comment)}`;
    return s;
  });
  if (pks.length) defs.push(`PRIMARY KEY (${pks.map((r) => qi(r.name.trim())).join(', ')})`);
  uniques.forEach((r) => defs.push(`UNIQUE KEY ${qi(r.name.trim())} (${qi(r.name.trim())})`));
  indexes.forEach((r) => defs.push(`KEY ${qi(r.name.trim())} (${qi(r.name.trim())})`));
  fulltexts.forEach((r) => defs.push(`FULLTEXT KEY ${qi(r.name.trim())} (${qi(r.name.trim())})`));
  const cs = collation ? collation.split('_')[0] : 'utf8mb4';
  return `CREATE TABLE ${qi(tname)} (\n  ${defs.join(',\n  ')}\n) ENGINE=${engine} DEFAULT CHARSET=${cs} COLLATE=${collation || 'utf8mb4_unicode_ci'}${comment ? ` COMMENT=${strLit(comment)}` : ''}`;
}

export function columnSql(f, orig) {
  if (!TYPE_RE.test(f.type.trim())) {
    throw new Error("Invalid data type (e.g. INT, VARCHAR(100), DECIMAL(10,2), ENUM('a','b'))");
  }
  let sql = f.type.trim();
  if (f.attr && /^(UNSIGNED|ZEROFILL|UNSIGNED ZEROFILL)$/i.test(f.attr) && !new RegExp(f.attr, 'i').test(sql)) {
    sql += ' ' + f.attr;
  }
  const col = f.collation ?? orig.collation;
  if (col && /char|text|enum|set/i.test(f.type)) {
    sql += ` CHARACTER SET ${col.split('_')[0]} COLLATE ${col}`;
  }
  sql += f.nullable ? ' NULL' : ' NOT NULL';
  if (f.ai) sql += ' AUTO_INCREMENT';
  if (!f.ai) {
    if (f.defMode === 'NULL' && f.nullable) sql += ' DEFAULT NULL';
    else if (f.defMode === 'CURRENT_TIMESTAMP') sql += ' DEFAULT CURRENT_TIMESTAMP';
    else if (f.defMode === 'USER') sql += ' DEFAULT ' + defLit(f.def);
    else if (f.defMode === undefined && f.nullable) sql += ' DEFAULT NULL';
  }
  const origOnUpdate = /on update (.+)$/i.exec(orig.extra || '');
  if (f.onUpdate) {
    sql += ` ON UPDATE ${origOnUpdate ? origOnUpdate[1] : 'CURRENT_TIMESTAMP'}`;
  } else if (origOnUpdate && f.onUpdate !== false) {
    sql += ` ON UPDATE ${origOnUpdate[1]}`;
  }
  if (f.comment) sql += ` COMMENT ${strLit(f.comment)}`;
  return sql;
}