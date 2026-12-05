import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function readBundledTaxTablesJson(): string | null {
  const cwd = process.cwd();
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(cwd, 'client/dist/rules/tax-tables.json'),
    path.resolve(cwd, 'client/public/rules/tax-tables.json'),
    path.resolve(here, '../../../client/dist/rules/tax-tables.json'),
    path.resolve(here, '../../../client/public/rules/tax-tables.json'),
    path.resolve(here, '../../client/dist/rules/tax-tables.json'),
    path.resolve(here, '../../client/public/rules/tax-tables.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p, 'utf8');
      }
    } catch {
      // try next
    }
  }
  return null;
}
