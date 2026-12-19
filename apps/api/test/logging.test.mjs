import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { createLogCapture, flushLogs, getTestConfig } from './helpers.mjs';

test('logger redacts authorization, cookies, tokens, passwords, API keys and wallet secrets', () => {
  const { logger, text } = createLogCapture();
  const markers = {
    authorization: 'Bearer auth-secret-marker',
    cookie: 'session=cookie-secret-marker',
    requestApiKey: 'request-api-key-marker',
    setCookie: 'refresh=set-cookie-marker',
    password: 'password-marker',
    token: 'token-marker',
    apiKey: 'api-key-marker',
    secret: 'secret-marker',
    privateKey: 'private-key-marker',
    recoveryPhrase: 'recovery-phrase-marker',
    signedXdr: 'signed-xdr-marker',
    nestedPassword: 'nested-password-marker',
    nestedAccessToken: 'nested-access-token-marker',
    nestedApiKey: 'nested-api-key-marker',
  };

  logger.info(
    {
      req: {
        headers: {
          authorization: markers.authorization,
          cookie: markers.cookie,
          'x-api-key': markers.requestApiKey,
        },
      },
      res: { headers: { 'set-cookie': markers.setCookie } },
      password: markers.password,
      token: markers.token,
      apiKey: markers.apiKey,
      secret: markers.secret,
      privateKey: markers.privateKey,
      recoveryPhrase: markers.recoveryPhrase,
      signedXdr: markers.signedXdr,
      nested: {
        password: markers.nestedPassword,
        accessToken: markers.nestedAccessToken,
        apiKey: markers.nestedApiKey,
      },
    },
    'redaction test',
  );

  const output = text();
  for (const [name, marker] of Object.entries(markers)) {
    assert.equal(output.includes(marker), false, `log leaked ${name}`);
  }
  assert.match(output, /\[Redacted\]/);
});

test('logger recursively redacts sensitive fields in nested objects and arrays while keeping safe metadata', () => {
  const { logger, records, text } = createLogCapture();
  const markers = {
    deepPassword: 'deep-password-marker',
    deepToken: 'deep-token-marker',
    deepSecretKey: 'deep-secret-key-marker',
    deepApiKey: 'deep-api-key-marker',
    arrayAuthorization: 'array-authorization-marker',
    arrayCookie: 'array-cookie-marker',
    arrayToken: 'array-token-marker',
    arrayPrivateKey: 'array-private-key-marker',
    arrayMnemonic: 'array-mnemonic-marker',
    arrayRecoveryPhrase: 'array-recovery-phrase-marker',
    arraySignedXdr: 'array-signed-xdr-marker',
    arraySession: 'array-session-marker',
  };
  const safeMetadata = {
    requestId: 'req_safe_metadata',
    method: 'POST',
    path: '/api/v1/example',
    statusCode: 200,
    serviceName: 'orbitpay-api',
    displayName: 'Visible User',
    publicKey: 'GSAFE_PUBLIC_KEY_MARKER',
    note: 'visible-note-marker',
    eventId: 'visible-event-id',
  };

  logger.info(
    {
      requestId: safeMetadata.requestId,
      method: safeMetadata.method,
      path: safeMetadata.path,
      statusCode: safeMetadata.statusCode,
      serviceInfo: { name: safeMetadata.serviceName, environment: 'test' },
      user: {
        displayName: safeMetadata.displayName,
        credentials: {
          password: markers.deepPassword,
          token: markers.deepToken,
        },
        wallet: {
          publicKey: safeMetadata.publicKey,
          secretKey: markers.deepSecretKey,
        },
      },
      metadata: {
        apiKey: markers.deepApiKey,
        note: safeMetadata.note,
      },
      events: [
        {
          id: safeMetadata.eventId,
          authorization: markers.arrayAuthorization,
          nested: { cookie: markers.arrayCookie },
        },
        {
          id: safeMetadata.eventId,
          token: markers.arrayToken,
          privateKey: markers.arrayPrivateKey,
          mnemonic: markers.arrayMnemonic,
          recoveryPhrase: markers.arrayRecoveryPhrase,
          signedXdr: markers.arraySignedXdr,
          session: markers.arraySession,
        },
      ],
    },
    'recursive redaction test',
  );

  const output = text();
  for (const [name, marker] of Object.entries(markers)) {
    assert.equal(output.includes(marker), false, `log leaked ${name}`);
  }

  const record = records().find((entry) => entry.msg === 'recursive redaction test');
  assert.ok(record, 'serialized log record should exist');
  assert.equal(record.requestId, safeMetadata.requestId);
  assert.equal(record.method, safeMetadata.method);
  assert.equal(record.path, safeMetadata.path);
  assert.equal(record.statusCode, safeMetadata.statusCode);
  assert.equal(record.serviceInfo.name, safeMetadata.serviceName);
  assert.equal(record.serviceInfo.environment, 'test');
  assert.equal(record.user.displayName, safeMetadata.displayName);
  assert.equal(record.user.wallet.publicKey, safeMetadata.publicKey);
  assert.equal(record.metadata.note, safeMetadata.note);
  assert.equal(record.events[0].id, safeMetadata.eventId);
  assert.equal(record.events[1].id, safeMetadata.eventId);
  assert.deepEqual(record.user.credentials, {
    password: '[Redacted]',
    token: '[Redacted]',
  });
  assert.equal(record.user.wallet.secretKey, '[Redacted]');
  assert.equal(record.metadata.apiKey, '[Redacted]');
  assert.equal(record.events[0].authorization, '[Redacted]');
  assert.deepEqual(record.events[0].nested, { cookie: '[Redacted]' });
  assert.equal(record.events[1].token, '[Redacted]');
  assert.equal(record.events[1].privateKey, '[Redacted]');
  assert.equal(record.events[1].mnemonic, '[Redacted]');
  assert.equal(record.events[1].recoveryPhrase, '[Redacted]');
  assert.equal(record.events[1].signedXdr, '[Redacted]');
  assert.equal(record.events[1].session, '[Redacted]');
});

test('logger recursively redacts sensitive fields in child logger bindings and arrays while keeping safe metadata', () => {
  const { logger, records, text } = createLogCapture();
  const markers = {
    deepPassword: 'child-binding-password-marker',
    deepToken: 'child-binding-token-marker',
    arrayApiKey: 'child-array-api-key-marker',
    arrayPrivateKey: 'child-array-private-key-marker',
    arraySessionToken: 'child-array-session-token-marker',
    nestedArrayRecoveryPhrase: 'child-nested-array-recovery-marker',
  };
  const safe = {
    requestId: 'req_child_binding_safe',
    method: 'POST',
    path: '/api/v1/child-binding',
    harmless: 'child-harmless-marker',
    eventId: 'child-event-id',
  };
  const child = logger.child({
    requestId: safe.requestId,
    method: safe.method,
    path: safe.path,
    context: {
      service: 'orbitpay-api',
      auth: { credentials: { password: markers.deepPassword, token: markers.deepToken } },
      events: [
        {
          id: safe.eventId,
          apiKey: markers.arrayApiKey,
          metadata: { privateKey: markers.arrayPrivateKey, note: safe.harmless },
        },
        { id: safe.eventId, nested: { sessionToken: markers.arraySessionToken } },
        { id: safe.eventId, deep: [{ recoveryPhrase: markers.nestedArrayRecoveryPhrase }] },
      ],
    },
  });

  child.info('child binding redaction test');

  const output = text();
  for (const [name, marker] of Object.entries(markers)) {
    assert.equal(output.includes(marker), false, `log leaked ${name}`);
  }

  const record = records().find((entry) => entry.msg === 'child binding redaction test');
  assert.ok(record, 'serialized child log record should exist');
  assert.equal(record.requestId, safe.requestId);
  assert.equal(record.method, safe.method);
  assert.equal(record.path, safe.path);
  assert.equal(record.context.service, 'orbitpay-api');
  assert.equal(record.context.events[0].id, safe.eventId);
  assert.equal(record.context.events[0].metadata.note, safe.harmless);
  assert.deepEqual(record.context.auth.credentials, {
    password: '[Redacted]',
    token: '[Redacted]',
  });
  assert.equal(record.context.events[0].apiKey, '[Redacted]');
  assert.equal(record.context.events[0].metadata.privateKey, '[Redacted]');
  assert.equal(record.context.events[1].nested.sessionToken, '[Redacted]');
  assert.equal(record.context.events[2].deep[0].recoveryPhrase, '[Redacted]');
});

test('production child logger bindings suppress error stacks and raw messages', () => {
  const { logger, records, text } = createLogCapture({ nodeEnv: 'production' });
  const child = logger.child({
    requestId: 'req_production_child_error',
    err: new Error('child-binding-production-raw-message'),
    context: { note: 'child-production-safe-note' },
  });

  child.error('child production error');

  const output = text();
  assert.equal(output.includes('child-binding-production-raw-message'), false);
  assert.equal(output.includes('stack'), false);

  const record = records().find((entry) => entry.msg === 'child production error');
  assert.ok(record, 'serialized child error record should exist');
  assert.equal(record.requestId, 'req_production_child_error');
  assert.equal(record.context.note, 'child-production-safe-note');
  assert.deepEqual(record.err, { type: 'Error' });
});

test('request logs omit raw bodies, sensitive query values and credential headers', async () => {
  const { logger, text } = createLogCapture();
  const app = createApp({ config: getTestConfig(), logger });
  const bodyMarker = 'SuperSecretBodyMarker123';
  const queryMarker = 'SensitiveQueryMarker456';
  const authMarker = 'Bearer RequestAuthMarker789';
  const cookieMarker = 'session=RequestCookieMarker012';

  await request(app)
    .post(`/api/v1/not-found?token=${queryMarker}`)
    .set('Authorization', authMarker)
    .set('Cookie', cookieMarker)
    .set('X-Request-Id', 'req_logging_test')
    .send({ password: bodyMarker, note: 'body-note-marker' })
    .expect(404);
  await flushLogs();

  const output = text();
  assert.equal(output.includes(bodyMarker), false);
  assert.equal(output.includes('body-note-marker'), false);
  assert.equal(output.includes(queryMarker), false);
  assert.equal(output.includes('RequestAuthMarker789'), false);
  assert.equal(output.includes('RequestCookieMarker012'), false);
  assert.match(output, /\/api\/v1\/not-found/);
  assert.match(output, /"requestId":"req_logging_test"/);

  const records = [];
  for (const line of output.split('\n')) {
    if (line.trim() === '') continue;
    records.push(JSON.parse(line));
  }
  assert.ok(records.some((record) => record.requestId === 'req_logging_test'));
});
