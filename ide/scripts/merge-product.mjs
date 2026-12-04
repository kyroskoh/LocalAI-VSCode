#!/usr/bin/env node
// Merges ide/product.overrides.json over vscode/product.json, expanding ${VAR} from the environment.
// Usage: node merge-product.mjs <upstream product.json> <overrides.json> [--version-suffix X]
import fs from 'node:fs';

const [productPath, overridesPath] = process.argv.slice(2);
if (!productPath || !overridesPath) {
  console.error('usage: merge-product.mjs <product.json> <overrides.json>');
  process.exit(2);
}

const expand = (value) =>
  typeof value === 'string'
    ? value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name) => {
        if (process.env[name] === undefined) {
          throw new Error(`product override references unset variable ${name}`);
        }
        return process.env[name];
      })
    : Array.isArray(value)
      ? value.map(expand)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expand(v)]))
        : value;

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = isObject(v) && isObject(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

const product = JSON.parse(fs.readFileSync(productPath, 'utf8'));
const overrides = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
const remove = overrides.$remove ?? [];
delete overrides.$remove;
delete overrides.$comment;

let merged = merge(product, expand(overrides));
for (const key of remove) {
  delete merged[key];
}

// Optional internal Open VSX marketplace; otherwise the IDE has no extension gallery at all.
const openVsx = (process.env.OPENVSX_URL ?? '').replace(/\/+$/, '');
if (openVsx) {
  merged.extensionsGallery = {
    serviceUrl: `${openVsx}/vscode/gallery`,
    itemUrl: `${openVsx}/vscode/item`,
    extensionUrlTemplate: `${openVsx}/vscode/gallery/{publisher}/{name}/latest`,
    controlUrl: '',
    nlsBaseUrl: '',
  };
  merged.linkProtectionTrustedDomains = [...new Set([...(merged.linkProtectionTrustedDomains ?? []), openVsx])];
}

fs.writeFileSync(productPath, JSON.stringify(merged, null, '\t') + '\n');
console.log(`product.json branded as "${merged.nameLong}" (${merged.applicationName}); gallery: ${openVsx || 'none (offline)'}`);
