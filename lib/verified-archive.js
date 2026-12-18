'use strict';
const fs = require('node:fs');
const path = require('node:path');

// GNU sha256sum output can use binary mode (*) and relative names (./).
function checksumFor(text, names) {
  const matches = new Set();
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([\da-f]{64})\s+\*?(?:\.\/)?(.+)$/i);
    if (match && names.includes(match[2])) matches.add(match[1].toLowerCase());
  }
  if (matches.size > 1) throw Error('Conflicting SHA-256 entries');
  return [...matches][0];
}

// Swap only after extracting and validating the new tree on the same volume.
// Keep the old tree outside the staging directory until commit succeeds.
function replaceDirectory(source, dest, commit = () => {}) {
  const old = fs.existsSync(dest) ? fs.mkdtempSync(path.join(path.dirname(dest), '.previous-')) : null;
  const saved = old && path.join(old, 'original');
  let moved = false,
    installed = false;
  try {
    if (old) {
      fs.renameSync(dest, saved);
      moved = true;
    }
    fs.renameSync(source, dest);
    installed = true;
    commit();
  } catch (error) {
    if (installed) fs.renameSync(dest, source);
    if (moved) fs.renameSync(saved, dest);
    throw error;
  } finally {
    if (old && !fs.existsSync(saved)) fs.rmdirSync(old);
  }
  if (old) fs.rmSync(old, { recursive: true, force: true, maxRetries: 3 });
}
module.exports = { checksumFor, replaceDirectory };
