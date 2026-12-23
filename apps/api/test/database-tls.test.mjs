import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPoolConfig,
  createDatabaseService,
  resolveCaCertificatePath,
} from '../dist/lib/database.js';
import { buildCliDatabaseUrl } from '../prisma7.config.ts';

// Test-only self-signed certificate. This is not the Supabase CA and is not a secret.
const TEST_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIDFzCCAf+gAwIBAgIUDsco+Ll/eYgNTaIXrdbZ4nILPUQwDQYJKoZIhvcNAQEL
BQAwGzEZMBcGA1UEAwwQb3JiaXRwYXktdGVzdC1jYTAeFw0yNjEyMjAxODMxMjla
Fw0zNjEyMTcxODMxMjlaMBsxGTAXBgNVBAMMEG9yYml0cGF5LXRlc3QtY2EwggEi
MA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDPg6ZuOSCg7hjgNY1DQJ2E7vSX
kXusRb4yAtiOsm+DSw4OxFQcUkClfJbv64MX+pJFqIrbax+fB5U8sPIebv+WRutJ
ITHlPMeNqX/H5T94bqdWrZuu3A2HkUT5NhQwaO4oiHKHSxx3Hdg5sdLvZOwk0rbm
DZZInbreJr4cW9reG3kpGHxFLdG5DZ4uv3iOBELDzLpeZ6EY9+sGvI9A4uSXjvkJ
M2GAeAS2cK6L7j0qrURrl2oPnHYq7fECGdy3dFLtXmL3jUnEQL1vS0EpwrT5UZix
I444obmBm/KSIOdGubrqk1QdWKF6H6RTHZ08I1hgYlVWIKFeSYy4ejBY1XEJAgMB
AAGjUzBRMB0GA1UdDgQWBBRvDHyxpYYbjgp3r/VypZLw7Wl0gTAfBgNVHSMEGDAW
gBRvDHyxpYYbjgp3r/VypZLw7Wl0gTAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3
DQEBCwUAA4IBAQBuyMvPXKpzlIrb9F3rRDm+OGENpXi2d7rstfJYSfY+Eslkg6s7
lq3wbkJ/JXKptkU+2CX8ze5Af1jZe3Ee3ZYyepuFcPNhw59mtwxig6jnlGLiiTFd
3m0qoT5pH2yrbwWkXg4LMi6Neuj4GN5pyObShNNtLN1rJMfZWBVTthnwMSulyIEr
kOoKMbR2j6mejtsf3H9TyNmQTaMrmfN+S3lJz8eAwNBplVWIWFkiNkNkNF6YEkrH
DmZb6tKpsu89ahSn16s72MRxmS9g4Bzq1Sm4VVaNurDlvxqIPIccL4W2YCyDpsKE
Ybw2Qv4sHUDFF/VtZ+ZWRRYQOKf2ta32hHg9
-----END CERTIFICATE-----
`;

const POOLER_URL =
  'postgresql://postgres.projectref:enc%40oded@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require';
const LOCAL_CA_PATH = fileURLToPath(new URL('../certs/prod-ca-2021.crt', import.meta.url));

function createTempCert(pem = TEST_CA_PEM) {
  const directory = mkdtempSync(join(tmpdir(), 'orbitpay-ca-'));
  const path = join(directory, 'prod-ca-2021.crt');
  writeFileSync(path, pem, 'utf8');
  return {
    directory,
    path,
    cleanup() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('runtime pool config trusts the configured CA and keeps TLS verification enabled', () => {
  const cert = createTempCert();
  try {
    const pool = buildPoolConfig(POOLER_URL, cert.path, true);
    assert.equal(pool.host, 'aws-0-eu-west-2.pooler.supabase.com');
    assert.equal(pool.port, 5432);
    assert.equal(pool.user, 'postgres.projectref');
    assert.equal(pool.password, 'enc@oded');
    assert.equal(pool.database, 'postgres');
    assert.equal(pool.ssl.rejectUnauthorized, true);
    assert.equal(pool.ssl.ca, TEST_CA_PEM);
  } finally {
    cert.cleanup();
  }
});

test('configured CA path resolves from DATABASE_CA_CERT_PATH and fails closed on bad files', () => {
  assert.deepEqual(
    resolveCaCertificatePath({ DATABASE_CA_CERT_PATH: '/etc/secrets/prod-ca-2021.crt' }),
    { path: '/etc/secrets/prod-ca-2021.crt', required: true },
  );
  assert.deepEqual(resolveCaCertificatePath({}), {
    path: LOCAL_CA_PATH,
    required: false,
  });

  const missingMarker = 'missing-ca-path-marker';
  assert.throws(
    () => buildPoolConfig(POOLER_URL, `/nonexistent/${missingMarker}`, true),
    (error) => {
      assert.match(error.message, /Database CA certificate is missing or unreadable\./u);
      assert.equal(error.message.includes(missingMarker), false);
      return true;
    },
  );

  const cert = createTempCert();
  try {
    // Reading a directory is an unreadable-path error on every supported platform.
    assert.throws(
      () => buildPoolConfig(POOLER_URL, cert.directory, true),
      /Database CA certificate is missing or unreadable\./u,
    );
  } finally {
    cert.cleanup();
  }

  const invalid = createTempCert('not a certificate');
  try {
    assert.throws(
      () => buildPoolConfig(POOLER_URL, invalid.path, true),
      /Database CA certificate is not a valid PEM certificate\./u,
    );
  } finally {
    invalid.cleanup();
  }

  // Local fallback keeps using the system CA store with verification enabled.
  const fallback = buildPoolConfig(POOLER_URL, '/nonexistent/local-ca.pem', false);
  assert.equal(fallback.ssl, true);
});

test('database service reads DATABASE_CA_CERT_PATH and fails closed during startup', async () => {
  const previous = process.env.DATABASE_CA_CERT_PATH;
  const cert = createTempCert();
  try {
    process.env.DATABASE_CA_CERT_PATH = '/nonexistent/prod-ca-2021.crt';
    assert.throws(
      () => createDatabaseService(POOLER_URL),
      /Database CA certificate is missing or unreadable\./u,
    );

    process.env.DATABASE_CA_CERT_PATH = cert.path;
    const database = createDatabaseService(
      'postgresql://test_user:test_password@127.0.0.1:1/orbitpay_test?sslmode=require',
    );
    assert.equal(await database.check(), 'unavailable');
    await database.close();
  } finally {
    if (previous === undefined) delete process.env.DATABASE_CA_CERT_PATH;
    else process.env.DATABASE_CA_CERT_PATH = previous;
    cert.cleanup();
  }
});

test('Prisma CLI URL uses the same CA path and strict TLS parameters', () => {
  const configuredPath = '/etc/secrets/prod-ca-2021.crt';
  const result = buildCliDatabaseUrl(
    'postgresql://postgres.projectref:enc%40oded@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=disable&sslaccept=verify-full&uselibpqcompat=true&sslcert=/wrong/path',
    { DATABASE_CA_CERT_PATH: configuredPath },
  );
  assert.ok(result);
  const url = new URL(result);
  assert.equal(url.hostname, 'aws-0-eu-west-2.pooler.supabase.com');
  assert.equal(url.port, '5432');
  assert.equal(url.searchParams.get('sslmode'), 'require');
  assert.equal(url.searchParams.get('sslaccept'), 'strict');
  assert.equal(url.searchParams.get('sslcert'), configuredPath);
  assert.equal(url.searchParams.has('uselibpqcompat'), false);

  // A configured path is kept even when the file is absent at config evaluation
  // time, so migration connect fails closed instead of falling back.
  const missing = buildCliDatabaseUrl(
    'postgresql://user:pass@pooler.example.test:5432/db?sslmode=require',
    { DATABASE_CA_CERT_PATH: '/nonexistent/prod-ca-2021.crt' },
  );
  assert.ok(missing);
  assert.equal(new URL(missing).searchParams.get('sslcert'), '/nonexistent/prod-ca-2021.crt');

  const local = buildCliDatabaseUrl(
    'postgresql://user:pass@pooler.example.test:5432/db?sslmode=require',
    {},
  );
  assert.ok(local);
  const localUrl = new URL(local);
  assert.equal(localUrl.searchParams.get('sslmode'), 'require');
  assert.equal(localUrl.searchParams.get('sslaccept'), 'strict');
  if (existsSync(LOCAL_CA_PATH)) {
    assert.equal(localUrl.searchParams.get('sslcert'), LOCAL_CA_PATH);
  } else {
    assert.equal(localUrl.searchParams.has('sslcert'), false);
  }

  assert.equal(buildCliDatabaseUrl(undefined, {}), undefined);
});

test('database TLS configuration never disables certificate verification', () => {
  const databaseSource = readFileSync(new URL('../src/lib/database.ts', import.meta.url), 'utf8');
  const cliTlsSource = readFileSync(
    new URL('../src/lib/prisma-cli-tls.ts', import.meta.url),
    'utf8',
  );
  const prismaSource = readFileSync(new URL('../prisma7.config.ts', import.meta.url), 'utf8');
  for (const source of [databaseSource, cliTlsSource, prismaSource]) {
    assert.equal(/rejectUnauthorized\s*:\s*false/u.test(source), false);
    assert.equal(source.includes('NODE_TLS_REJECT_UNAUTHORIZED'), false);
  }
  assert.match(databaseSource, /rejectUnauthorized:\s*true/u);
  // The strict CLI parameters live in the shared helper that every Prisma
  // config uses; the default config must keep importing it.
  assert.match(cliTlsSource, /searchParams\.set\('sslmode', 'require'\)/u);
  assert.match(cliTlsSource, /searchParams\.set\('sslaccept', 'strict'\)/u);
  assert.match(cliTlsSource, /searchParams\.set\('sslcert'/u);
  assert.match(prismaSource, /prisma-cli-tls\.ts/u);
});
