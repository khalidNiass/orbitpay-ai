// Phase 1 + Phase 2 + Phase 3.1 foundation check. Uses Node built-ins only. No dependencies.
// Checks workspace layout, env templates, secret placeholders, CI network guard and approved dependencies.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

function compareDependencyMap(label, actual, approved) {
  const actualMap = actual ?? {};
  const issues = [];
  for (const [name, version] of Object.entries(approved)) {
    if (actualMap[name] !== version) issues.push(`${name} must be ${version}`);
  }
  for (const name of Object.keys(actualMap)) {
    if (!(name in approved)) issues.push(`${name} is not approved`);
  }
  assert(
    issues.length === 0,
    `${label} matches the approved exact versions`,
    `${label} mismatch: ${issues.join('; ')}`,
  );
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
  'apps/web/index.html',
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

// 4. No real .env files are tracked or unignored in Git. A local, ignored
// apps/api/.env is expected for development and must never be committed.
const envFilePattern = /(^|\/)\.env(\.[^/]+)?$/;
function gitFiles(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '');
}
let realEnvFiles = [];
try {
  const tracked = gitFiles(['ls-files', '-z']);
  const untracked = gitFiles(['ls-files', '--others', '--exclude-standard', '-z']);
  realEnvFiles = [...tracked, ...untracked].filter(
    (file) => envFilePattern.test(file) && !file.endsWith('.env.example'),
  );
} catch {
  fail('cannot inspect Git for real .env files');
}
assert(
  realEnvFiles.length === 0,
  'no tracked or unignored real .env files',
  `real env file found: ${realEnvFiles.join(', ')}`,
);

// 5. .gitignore protects env files but allows examples
const gitignore = read('.gitignore');
const ignoreLines = gitignore.split(/\r?\n/).map((line) => line.trim());
assert(
  ignoreLines.includes('.env') && ignoreLines.includes('!.env.example'),
  '.gitignore ignores .env and allows .env.example',
  '.gitignore must ignore .env and allow .env.example',
);

// 6. CI skeleton has no production-network activation
const ci = read('.github/workflows/ci.yml');
assert(
  !/mainnet/i.test(ci),
  'CI workflow has no mainnet references or variables',
  'CI workflow must not mention or set mainnet',
);

// 7. Dependencies: approved root tooling and approved Phase 2 frontend packages only
const approvedRootDevDependencies = {
  '@eslint/js': '10.0.1',
  '@types/node': '24.19.5',
  eslint: '10.17.0',
  'eslint-config-prettier': '10.2.0',
  'eslint-plugin-react-hooks': '7.1.1',
  globals: '17.15.0',
  prettier: '3.10.3',
  typescript: '6.0.3',
  'typescript-eslint': '8.76.0',
};
const approvedWebDependencies = {
  '@hookform/resolvers': '7.0.22',
  '@stellar/stellar-sdk': '17.5.0',
  '@stellar/varial-sdk': '7.0.0',
  '@tanstack/react-query': '5.108.7',
  react: '19.3.1',
  'react-dom': '19.3.1',
  'react-hook-form': '7.93.0',
  'react-router-dom': '7.18.8',
  zod: '4.6.7',
  zustand: '5.1.0',
};
const approvedWebDevDependencies = {
  '@axe-core/playwright': '4.14.1',
  '@playwright/test': '1.66.0',
  '@testing-library/dom': '10.4.2',
  '@testing-library/jest-dom': '8.0.0',
  '@testing-library/react': '16.3.3',
  '@testing-library/user-event': '14.6.15',
  '@types/react': '19.3.4',
  '@types/react-dom': '19.3.0',
  '@vitejs/plugin-react': '6.3.1',
  '@vitest/coverage-v8': '5.1.2',
  jsdom: '31.3.0',
  vite: '8.4.4',
  vitest: '5.1.2',
};
const approvedApiDependencies = {
  '@prisma/adapter-pg': '7.10.1',
  '@prisma/client': '7.10.1',
  '@stellar/stellar-sdk': '17.5.0',
  cors: '2.8.6',
  express: '5.3.0',
  helmet: '9.0.0',
  ioredis: '6.2.0',
  pg: '8.23.1',
  pino: '10.4.0',
  'pino-http': '11.0.0',
  zod: '4.6.7',
};
const approvedApiDevDependencies = {
  '@types/cors': '2.8.19',
  '@types/express': '5.0.6',
  '@types/pg': '8.23.1',
  '@types/supertest': '7.2.1',
  prisma: '7.10.1',
  supertest: '7.3.2',
};

const pkg = JSON.parse(read('package.json'));
const rootRuntimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
assert(
  rootRuntimeDeps.length === 0,
  'root package.json has no runtime dependencies',
  `root package.json has runtime dependencies: ${rootRuntimeDeps.join(', ')}`,
);
compareDependencyMap(
  'root package.json devDependencies',
  pkg.devDependencies,
  approvedRootDevDependencies,
);

const expectedOverrides = {
  '@prisma/config': { effect: '3.22.1' },
  '@stellar/varial-sdk': { semver: '7.8.6' },
};
assert(
  JSON.stringify(pkg.overrides ?? {}) === JSON.stringify(expectedOverrides),
  'root overrides contain only the reviewed security patches',
  'root overrides must contain only the reviewed security patches',
);

const apiPkg = JSON.parse(read('apps/api/package.json'));
compareDependencyMap(
  'apps/api/package.json dependencies',
  apiPkg.dependencies,
  approvedApiDependencies,
);
compareDependencyMap(
  'apps/api/package.json devDependencies',
  apiPkg.devDependencies,
  approvedApiDevDependencies,
);

const sharedPkg = JSON.parse(read('packages/shared/package.json'));
const sharedCount = Object.keys({
  ...sharedPkg.dependencies,
  ...sharedPkg.devDependencies,
}).length;
assert(
  sharedCount === 0,
  'packages/shared/package.json: no dependencies',
  'packages/shared/package.json: must not list dependencies in Phase 3.1',
);

const webPkg = JSON.parse(read('apps/web/package.json'));
compareDependencyMap(
  'apps/web/package.json dependencies',
  webPkg.dependencies,
  approvedWebDependencies,
);
compareDependencyMap(
  'apps/web/package.json devDependencies',
  webPkg.devDependencies,
  approvedWebDevDependencies,
);

const lock = JSON.parse(read('package-lock.json'));
const lockRoot = lock.packages?.[''] ?? {};
compareDependencyMap(
  'package-lock.json root devDependencies',
  lockRoot.devDependencies,
  approvedRootDevDependencies,
);
assert(
  !lockRoot.dependencies || Object.keys(lockRoot.dependencies).length === 0,
  'package-lock.json root has no runtime dependencies',
  'package-lock.json root has runtime dependencies',
);
const lockWeb = lock.packages?.['apps/web'] ?? {};
compareDependencyMap(
  'package-lock.json apps/web dependencies',
  lockWeb.dependencies,
  approvedWebDependencies,
);
compareDependencyMap(
  'package-lock.json apps/web devDependencies',
  lockWeb.devDependencies,
  approvedWebDevDependencies,
);
const lockApi = lock.packages?.['apps/api'] ?? {};
compareDependencyMap(
  'package-lock.json apps/api dependencies',
  lockApi.dependencies,
  approvedApiDependencies,
);
compareDependencyMap(
  'package-lock.json apps/api devDependencies',
  lockApi.devDependencies,
  approvedApiDevDependencies,
);

// Summary
for (const line of passed) console.log(`PASS: ${line}`);
for (const line of failures) console.error(`FAIL: ${line}`);
console.log(`\nFoundation check: ${passed.length} passed, ${failures.length} failed.`);
process.exit(failures.length === 0 ? 0 : 1);
