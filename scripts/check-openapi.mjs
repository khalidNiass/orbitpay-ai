// Phase 3.2 OpenAPI contract check. Uses Node built-ins only. No dependencies.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const passed = [];

function check(condition, message) {
  if (condition) passed.push(message);
  else failures.push(message);
}

let spec;
try {
  spec = JSON.parse(readFileSync(join(root, 'apps/api/openapi.json'), 'utf8'));
} catch (error) {
  console.error(`FAIL: OpenAPI document is not valid JSON: ${error.message}`);
  process.exit(1);
}

check(/^3\./u.test(spec.openapi), 'openapi version is 3.x');
check(typeof spec.info?.title === 'string' && spec.info.title.length > 0, 'info.title exists');
check(
  typeof spec.info?.version === 'string' && spec.info.version.length > 0,
  'info.version exists',
);

for (const path of ['/api/v1/health', '/api/v1/ready', '/api/docs']) {
  check(Boolean(spec.paths?.[path]?.get), `GET ${path} is defined`);
}

for (const path of [
  '/api/v1/auth/challenge',
  '/api/v1/auth/verify',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
]) {
  check(Boolean(spec.paths?.[path]?.post), `POST ${path} is defined`);
}
check(Boolean(spec.paths?.['/api/v1/auth/sessions']?.get), 'GET /api/v1/auth/sessions is defined');
check(Boolean(spec.paths?.['/api/v1/ai/messages']?.post), 'POST /api/v1/ai/messages is defined');
check(
  spec.paths?.['/api/v1/ai/messages']?.post?.security?.some(
    (item) => item.bearerAuth !== undefined,
  ) === true,
  'POST /api/v1/ai/messages requires bearer authentication',
);
check(
  spec.components?.schemas?.AiMessageRequest?.additionalProperties === false &&
    spec.components?.schemas?.AiMessageRequest?.properties?.message?.maxLength === 2000,
  'AI message request schema is strict and bounded to 2,000 characters',
);
check(
  Boolean(spec.components?.schemas?.AiMessageResponse?.properties?.result) &&
    Boolean(spec.components?.schemas?.AiPaymentCard) &&
    Boolean(spec.components?.schemas?.AiWarning),
  'AI transport response schemas are documented',
);
check(
  spec.components?.schemas?.AiRefusalResult?.properties?.reasonCode?.enum?.includes(
    'SECRET_INPUT',
  ) === true,
  'AI refusal reason codes include SECRET_INPUT',
);
check(
  ['AI_RATE_LIMITED', 'AI_UNAVAILABLE', 'RATE_LIMIT_UNAVAILABLE'].every((code) =>
    spec.components?.schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum?.includes(
      code,
    ),
  ),
  'AI error codes are documented',
);
check(Boolean(spec.paths?.['/api/v1/transactions']?.get), 'GET /api/v1/transactions is defined');
check(
  Boolean(spec.paths?.['/api/v1/transactions/{id}']?.get),
  'GET /api/v1/transactions/{id} is defined',
);
check(
  spec.paths?.['/api/v1/transactions']?.get?.security?.some((item) => item.bearerAuth) === true,
  'GET /api/v1/transactions requires bearer authentication',
);
check(
  spec.components?.schemas?.TransactionEntry?.properties?.status?.enum?.join(',') ===
    'SUCCESSFUL,FAILED,PENDING,UNVERIFIED',
  'transaction status enum is documented',
);
check(
  Boolean(spec.components?.securitySchemes?.bearerAuth) &&
    Boolean(spec.components?.securitySchemes?.cookieAuth),
  'bearer and refresh-cookie security schemes are defined',
);
check(
  spec.components?.schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum?.includes(
    'WRONG_NETWORK',
  ) === true,
  'WRONG_NETWORK error code is documented',
);
check(
  /production/iu.test(spec.paths?.['/api/docs']?.get?.description ?? ''),
  '/api/docs documents the production restriction',
);
check(
  Boolean(spec.paths?.['/api/v1/users/me/preferences']?.get),
  'GET /api/v1/users/me/preferences is defined',
);
check(
  Boolean(spec.paths?.['/api/v1/users/me/preferences']?.patch),
  'PATCH /api/v1/users/me/preferences is defined',
);
check(
  ['get', 'patch'].every((method) =>
    spec.paths?.['/api/v1/users/me/preferences']?.[method]?.security?.some(
      (item) => item.bearerAuth !== undefined,
    ),
  ),
  'user preference endpoints require bearer authentication',
);
check(
  spec.components?.schemas?.UpdateUserPreferencesRequest?.additionalProperties === false &&
    spec.components?.schemas?.UpdateUserPreferencesRequest?.minProperties === 1 &&
    spec.components?.schemas?.UserNotificationPreferences?.additionalProperties === false,
  'user preference update schema is strict and requires at least one field',
);
check(
  spec.components?.schemas?.UserPreferences?.properties?.fiatCurrency?.nullable === true &&
    spec.components?.schemas?.UserPreferences?.properties?.notifications?.nullable === true,
  'nullable user preference fields are documented',
);
check(
  spec.components?.schemas?.UserNotificationPreferences?.additionalProperties === false &&
    [...(spec.components?.schemas?.UserNotificationPreferences?.required ?? [])]
      .sort()
      .join(',') === 'limitWarnings,paymentResults,productNews,securityAlerts' &&
    ['paymentResults', 'limitWarnings', 'securityAlerts', 'productNews'].every(
      (key) =>
        spec.components?.schemas?.UserNotificationPreferences?.properties?.[key]?.type ===
        'boolean',
    ) &&
    ['fiatCurrency', 'notifications'].every(
      (key) =>
        spec.components?.schemas?.UpdateUserPreferencesRequest?.properties?.[key]?.nullable ===
        true,
    ) &&
    spec.components?.schemas?.UpdateUserPreferencesRequest?.properties?.saveConversations?.type ===
      'boolean',
  'user notification preference schema requires exact boolean keys and explicit nullable updates',
);
check(
  spec.components?.schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum?.includes(
    'DATABASE_UNAVAILABLE',
  ) === true,
  'DATABASE_UNAVAILABLE error code is documented',
);
check(
  Boolean(spec.paths?.['/api/v1/ai/conversations']?.get) &&
    Boolean(spec.paths?.['/api/v1/ai/conversations']?.delete) &&
    Boolean(spec.paths?.['/api/v1/ai/conversations/{id}']?.get) &&
    Boolean(spec.paths?.['/api/v1/ai/conversations/{id}']?.delete),
  'AI conversation endpoints are defined',
);
check(
  [
    ['/api/v1/ai/conversations', 'get'],
    ['/api/v1/ai/conversations', 'delete'],
    ['/api/v1/ai/conversations/{id}', 'get'],
    ['/api/v1/ai/conversations/{id}', 'delete'],
  ].every(([path, method]) =>
    spec.paths?.[path]?.[method]?.security?.some((item) => item.bearerAuth !== undefined),
  ),
  'AI conversation endpoints require bearer authentication',
);
check(
  spec.paths?.['/api/v1/ai/conversations']?.get?.parameters?.find(
    (parameter) => parameter.name === 'limit',
  )?.schema?.maximum === 50 &&
    spec.paths?.['/api/v1/ai/conversations/{id}']?.get?.parameters?.find(
      (parameter) => parameter.name === 'limit',
    )?.schema?.maximum === 100,
  'AI conversation pagination limits match the API (50 and 100)',
);
check(
  spec.components?.schemas?.AiConversationMetadata?.additionalProperties === false &&
    spec.components?.schemas?.AiConversationMessage?.additionalProperties === false &&
    spec.components?.schemas?.AiConversationMessage?.properties?.toolCalls === undefined &&
    spec.components?.schemas?.AiConversationMessage?.properties?.role?.enum?.join(',') ===
      'USER,ASSISTANT',
  'AI conversation response schemas are strict and omit internal message fields',
);
check(
  ['conversation', 'messages', 'total', 'page', 'limit', 'totalPages', 'hasMore'].every(
    (field) =>
      spec.components?.schemas?.AiConversationDetailResponse?.required?.includes(field) === true,
  ) &&
    spec.components?.schemas?.AiConversationClearResponse?.properties?.deleted?.type === 'integer',
  'AI conversation detail and clear response schemas are documented',
);
check(
  spec.components?.schemas?.AiMessageRequest?.properties?.conversationId?.format === 'uuid' &&
    spec.components?.schemas?.AiMessageRequest?.properties?.conversationId?.nullable === true &&
    spec.components?.schemas?.AiMessageRequest?.properties?.ephemeralHistory?.maxItems === 20,
  'AI message request supports optional conversationId and bounded ephemeral history',
);
check(
  Boolean(spec.paths?.['/api/v1/ai/messages']?.post?.responses?.['404']) &&
    Boolean(spec.paths?.['/api/v1/ai/messages']?.post?.responses?.['409']) &&
    /DATABASE_UNAVAILABLE/u.test(
      spec.paths?.['/api/v1/ai/messages']?.post?.responses?.['503']?.description ?? '',
    ),
  'AI message persistence error responses are documented',
);

const refs = [];
function collect(value) {
  if (Array.isArray(value)) {
    for (const item of value) collect(item);
  } else if (value !== null && typeof value === 'object') {
    if (typeof value.$ref === 'string') refs.push(value.$ref);
    for (const nested of Object.values(value)) collect(nested);
  }
}
collect(spec);
for (const ref of refs) {
  check(ref.startsWith('#/'), `local ref: ${ref}`);
  if (ref.startsWith('#/')) {
    const parts = ref
      .slice(2)
      .split('/')
      .map((part) => part.replace(/~1/gu, '/').replace(/~0/gu, '~'));
    let target = spec;
    for (const part of parts) target = target?.[part];
    check(target !== undefined, `ref resolves: ${ref}`);
  }
}

for (const line of passed) console.log(`PASS: ${line}`);
for (const line of failures) console.error(`FAIL: ${line}`);
console.log(`\nOpenAPI check: ${passed.length} passed, ${failures.length} failed.`);
process.exit(failures.length === 0 ? 0 : 1);
