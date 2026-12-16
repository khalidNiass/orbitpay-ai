// Phase 1 foundation check. Uses Node built-ins only. No dependencies.
// Checks workspace layout, env template completeness, secret placeholders and the CI mainnet guard.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const passed = [];

function ok(message) {
  passed.push(message);
}

function fail(message) {
  failures.push(message);
}

function read(relPath) {
  return readFileSync(join(root, relPath), 'utf8');
}

function assert(condition, passMessage, failMessage) {
  if (condition) {
    ok(passMessage);
  } else {
    fail(failMessage);
  }
}

function parseEnvExample(relPath) {
  const values = new Map();
  const lines = read(relPath).split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) {
      fail(`${relPath}: line is not KEY=VALUE: ${trimmed}`);
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (values.has(key)) fail(`${relPath}: duplicate env name ${key}`);
    values.set(key, value);
  }
  return values;
}

function registryNames() {
  const doc = read('docs/04-TECHNOLOGY-STACK.md');
  const start = doc.indexOf('### 7.1');
  const end = doc.indexOf('### 7.3');
  if (start === -1 || end === -1) {
    fail('docs/04-TECHNOLOGY-STACK.md: cannot locate env registry sections 7.1-7.3');
    return { web: [], api: [] };
  }
  const section = doc.slice(start, end);
  const names = new Set();
  for (const line of section.split(/\r?\n/)) {
    const match = /^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/.exec(line);
    if (match) names.add(match[1]);
  }
  const web = [];
  const api = [];
  for (const name of names) {
    if (name.startsWith('VITE_')) web.push(name);
    else api.push(name);
  }
  return { web: web.sort(), api: api.sort() };
}

// 1. Workspace layout
const requiredFiles = [
  'package.json',
  'package-lock.json',
  '.nvmrc',
  '.editorconfig',
  'tsconfig.base.json',
  '.gitignore',
  '.github/workflows/ci.yml',
  'apps/web/package.json',
  'apps/api/package.json',
  'packages/shared/package.json',
  'apps/web/.env.example',
  'apps/api/.env.example',
];
for (const relPath of requiredFiles) {
  assert(existsSync(join(root, relPath)), `present: ${relPath}`, `missing: ${relPath}`);
}

// 2. Env template names match the approved registry (04 section 7.1 and 7.2)
const registry = registryNames();
const webEnv = parseEnvExample('apps/web/.env.example');
const apiEnv = parseEnvExample('apps/api/.env.example');

function compareNames(label, expected, actual) {
  const expectedSet = new Set(expected);
  for (const name of expectedSet) {
    if (!actual.has(name)) fail(`${label}: missing approved env name ${name}`);
  }
  for (const name of actual.keys()) {
    if (!expectedSet.has(name)) fail(`${label}: unknown env name ${name} (not in 04 section 7)`);
  }
  if (!failures.some((item) => item.startsWith(`${label}:`))) {
    ok(`${label}: all ${expected.length} approved names present; no unknown names`);
  }
}
compareNames('web env template', registry.web, webEnv);
compareNames('api env template', registry.api, apiEnv);

// 3. Secret and security-critical values stay as placeholders
const mustBeEmpty = [
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'AI_PRIMARY_API_KEY',
  'AI_FALLBACK_API_KEY',
  'REDIS_TOKEN',
  'SUPABASE_SERVICE_ROLE_KEY',
  'FX_RATE_PROVIDER_API_KEY',
  'MONITORING_DSN',
  'MAINNET_APPROVAL_FLAG',
];
for (const name of mustBeEmpty) {
  if (!apiEnv.has(name)) continue;
  assert(
    apiEnv.get(name) === '',
    `api env template: ${name} is empty (placeholder only)`,
    `api env template: ${name} must be empty`,
  );
}

const secretPatterns = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'PEM private key'],
  [/\bS[A-Z2-7]{55}\b/, 'Stellar secret seed'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/, 'API key'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/, 'GitHub token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
];
for (const [label, env] of [
  ['apps/web/.env.example', webEnv],
  ['apps/api/.env.example', apiEnv],
]) {
  let clean = true;
  for (const [name, value] of env) {
    for (const [pattern, kind] of secretPatterns) {
      if (pattern.test(value)) {
        clean = false;
        fail(`${label}: ${name} looks like a real secret (${kind})`);
      }
    }
  }
  if (clean) ok(`${label}: no real-secret patterns in values`);
}

assert(
  webEnv.get('VITE_STELLAR_NETWORK') === 'testnet',
  'web env template: VITE_STELLAR_NETWORK is testnet',
  'web env template: VITE_STELLAR_NETWORK must be testnet',
);
assert(
  apiEnv.get('STELLAR_NETWORK') === 'testnet',
  'api env template: STELLAR_NETWORK is testnet',
  'api env template: STELLAR_NETWORK must be testnet',
);

// 4. No real .env files present in the repository tree
const envFilePattern = /^\.env(\..+)?$/;
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git') continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full);
    else if (envFilePattern.test(entry) && !entry.endsWith('.env.example')) {
      fail(`real env file found: ${relative(root, full)}`);
    }
  }
}
walk(root);
if (!failures.some((item) => item.startsWith('real env file found'))) {
  ok('no real .env files in repository');
}

// 5. .gitignore protects env files but allows examples
const gitignore = read('.gitignore');
const ignoreLines = gitignore.split(/\r?\n/).map((line) => line.trim());
assert(
  ignoreLines.includes('.env') && ignoreLines.includes('!.env.example'),
  '.gitignore ignores .env and allows .env.example',
  '.gitignore must ignore .env and allow .env.example',
);

// 6. CI skeleton has no mainnet activation
const ci = read('.github/workflows/ci.yml');
assert(
  !/mainnet/i.test(ci),
  'CI workflow has no mainnet references or variables',
  'CI workflow must not mention or set mainnet',
);

// 7. Dependencies: approved dev tooling only, no runtime dependencies
const pkg = JSON.parse(read('package.json'));
const runtimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
assert(
  runtimeDeps.length === 0,
  'root package.json has no runtime dependencies',
  `root package.json has runtime dependencies: ${runtimeDeps.join(', ')}`,
);

const approvedDevDependencies = {
  '@eslint/js': '10.0.1',
  '@types/node': '24.19.5',
  eslint: '10.17.0',
  'eslint-config-prettier': '10.2.0',
  globals: '17.15.0',
  prettier: '3.10.3',
  typescript: '6.0.3',
  'typescript-eslint': '8.76.0',
};
const devDeps = pkg.devDependencies ?? {};
const devIssues = [];
for (const [name, version] of Object.entries(approvedDevDependencies)) {
  if (devDeps[name] !== version) devIssues.push(`${name} must be ${version}`);
}
for (const name of Object.keys(devDeps)) {
  if (!(name in approvedDevDependencies)) devIssues.push(`${name} is not approved`);
}
assert(
  devIssues.length === 0,
  'root package.json devDependencies match the approved exact versions',
  `root package.json devDependencies mismatch: ${devIssues.join('; ')}`,
);

for (const relPath of [
  'apps/web/package.json',
  'apps/api/package.json',
  'packages/shared/package.json',
]) {
  const workspacePkg = JSON.parse(read(relPath));
  const count = Object.keys({
    ...workspacePkg.dependencies,
    ...workspacePkg.devDependencies,
  }).length;
  assert(
    count === 0,
    `${relPath}: no dependencies`,
    `${relPath}: must not list dependencies in Phase 1`,
  );
}

const lock = JSON.parse(read('package-lock.json'));
const lockRoot = lock.packages?.[''] ?? {};
const lockDev = lockRoot.devDependencies ?? {};
const lockIssues = [];
for (const [name, version] of Object.entries(approvedDevDependencies)) {
  if (lockDev[name] !== version) lockIssues.push(`${name} must be ${version}`);
}
for (const name of Object.keys(lockDev)) {
  if (!(name in approvedDevDependencies)) lockIssues.push(`${name} is not approved`);
}
if (lockRoot.dependencies && Object.keys(lockRoot.dependencies).length > 0) {
  lockIssues.push('runtime dependencies present');
}
assert(
  lockIssues.length === 0,
  'package-lock.json root matches approved tooling only',
  `package-lock.json root mismatch: ${lockIssues.join('; ')}`,
);

// Summary
for (const line of passed) console.log(`PASS: ${line}`);
for (const line of failures) console.error(`FAIL: ${line}`);
console.log(`\nFoundation check: ${passed.length} passed, ${failures.length} failed.`);
process.exit(failures.length === 0 ? 0 : 1);
