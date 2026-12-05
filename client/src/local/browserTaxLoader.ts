// Browser tax-tables loader — caches the static /rules/tax-tables.json fetched from the PWA shell or remote update feed

let bundledTaxTablesRaw: string | null = null;

export async function preloadBrowserTaxTables(url = './rules/tax-tables.json'): Promise<string | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) {
      const txt = await res.text();
      // Validate JSON before storing
      JSON.parse(txt);
      bundledTaxTablesRaw = txt;
      return txt;
    }
  } catch {
    // Offline fallback handled by cached Service Worker or built-in defaults
  }
  return bundledTaxTablesRaw;
}

export function setBundledTaxTablesJson(raw: string): void {
  bundledTaxTablesRaw = raw;
}

export function readBundledTaxTablesJson(): string | null {
  return bundledTaxTablesRaw;
}
