#!/usr/bin/env node
// Copies the compiled LocalAI extension into a built IDE as a built-in extension and bakes in
// organisation defaults from BIFROST_DEFAULT_* environment variables.
// Usage: node stage-extension.mjs <extension source dir> <target extensions dir>
import fs from 'node:fs';
import path from 'node:path';

const [src, targetRoot] = process.argv.slice(2);
if (!src || !targetRoot) {
  console.error('usage: stage-extension.mjs <extension dir> <app extensions dir>');
  process.exit(2);
}
if (!fs.existsSync(path.join(src, 'out', 'src', 'extension.js'))) {
  console.error(`extension is not compiled: run "npm ci && npm run compile" in ${src}`);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
const target = path.join(targetRoot, pkg.name);
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });

for (const entry of ['README.md', 'LICENSE', 'CHANGELOG.md', 'media', path.join('out', 'src')]) {
  const from = path.join(src, entry);
  if (fs.existsSync(from)) {
    fs.cpSync(from, path.join(target, entry), {
      recursive: true,
      filter: (p) => !p.endsWith('.map'),
    });
  }
}

const props = pkg.contributes.configuration.properties;
const setDefault = (key, value) => {
  if (!props[key]) throw new Error(`unknown setting ${key}`);
  props[key].default = value;
  console.log(`  default ${key} = ${JSON.stringify(value)}`);
};
const env = process.env;
if (env.BIFROST_DEFAULT_URL) setDefault('localai.bifrost.baseUrl', env.BIFROST_DEFAULT_URL);
if (env.BIFROST_DEFAULT_AUTH_HEADER) {
  const allowed = props['localai.bifrost.authHeader'].enum;
  if (!allowed.includes(env.BIFROST_DEFAULT_AUTH_HEADER)) {
    throw new Error(`BIFROST_DEFAULT_AUTH_HEADER must be one of ${allowed.join(', ')}`);
  }
  setDefault('localai.bifrost.authHeader', env.BIFROST_DEFAULT_AUTH_HEADER);
}
if (env.BIFROST_DEFAULT_MODELS) {
  setDefault('localai.bifrost.models', env.BIFROST_DEFAULT_MODELS.split(',').map((s) => s.trim()).filter(Boolean));
}
if (env.BIFROST_DEFAULT_MODEL) setDefault('localai.model', env.BIFROST_DEFAULT_MODEL);

// IDE-wide defaults for an offline product. Settings the running VS Code version does not know are ignored.
pkg.contributes.configurationDefaults = {
  ...(pkg.contributes.configurationDefaults ?? {}),
  'extensions.autoCheckUpdates': false,
  'extensions.autoUpdate': false,
  'workbench.enableExperiments': false,
  'workbench.settings.enableNaturalLanguageSearch': false,
  'npm.fetchOnlinePackageInfo': false,
};
// Opt-in: hide VS Code's built-in Copilot chat UI (sign-in prompts are noise in an air-gapped IDE).
// Verify against your VS Code version that it does not affect third-party inline completions.
if (env.IDE_HIDE_BUILTIN_CHAT === '1') {
  pkg.contributes.configurationDefaults['chat.disableAIFeatures'] = true;
}
// Built-in extensions have no devDependencies or scripts at runtime.
delete pkg.devDependencies;
delete pkg.scripts;
fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
console.log(`Staged ${pkg.name}@${pkg.version} as a built-in extension in ${target}`);
