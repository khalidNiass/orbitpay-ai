// Phase 1 minimal startup configuration validation foundation. Node built-ins only.
// Phase 3 integrates this module into Express startup and implements the full env contract.
// Error entries contain variable names and reason codes only. Never include values.

const NODE_ENVS = new Set(['development', 'test', 'production']);
const STELLAR_NETWORKS = new Set(['testnet', 'mainnet']);
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);
const REDIS_PROTOCOLS = new Set(['redis:', 'rediss:']);
const MIN_SECRET_BYTES = 32;

function readString(env, name) {
  return typeof env[name] === 'string' ? env[name] : undefined;
}

function isFilled(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isWeakSecret(value) {
  if (!isFilled(value)) return true;
  if (value !== value.trim()) return true;
  if (Buffer.byteLength(value, 'utf8') < MIN_SECRET_BYTES) return true;
  if (/^(.)\1+$/u.test(value)) return true;
  return false;
}

function isValidUrl(value, protocols) {
  if (!isFilled(value) || value !== value.trim()) return false;
  try {
    const url = new URL(value);
    return protocols.has(url.protocol) && url.hostname !== '';
  } catch {
    return false;
  }
}

export function validateStartupConfig(env = process.env, options = {}) {
  const source = env !== null && typeof env === 'object' ? env : {};
  const settings = options !== null && typeof options === 'object' ? options : {};
  const errors = [];
  const addError = (variable, reason) => errors.push(Object.freeze({ variable, reason }));

  const nodeEnv = readString(source, 'NODE_ENV');
  if (nodeEnv === undefined || nodeEnv === '') addError('NODE_ENV', 'missing');
  else if (!NODE_ENVS.has(nodeEnv)) addError('NODE_ENV', 'invalid');

  const network = readString(source, 'STELLAR_NETWORK');
  const approvalFlag = readString(source, 'MAINNET_APPROVAL_FLAG');
  let mainnetApproved = false;
  if (network === undefined || network === '') {
    addError('STELLAR_NETWORK', 'missing');
  } else if (!STELLAR_NETWORKS.has(network)) {
    addError('STELLAR_NETWORK', 'invalid');
  } else if (network === 'mainnet') {
    // Mainnet stays disabled unless an exact approved operator value is configured.
    const approvedFlag = settings.approvedMainnetFlag;
    if (approvalFlag === undefined || approvalFlag === '') {
      addError('MAINNET_APPROVAL_FLAG', 'missing');
    } else if (typeof approvedFlag !== 'string' || approvedFlag === '') {
      addError('MAINNET_APPROVAL_FLAG', 'mainnet-gate-not-configured');
    } else if (approvalFlag !== approvedFlag) {
      addError('MAINNET_APPROVAL_FLAG', 'invalid');
    } else {
      mainnetApproved = true;
    }
  } else if (isFilled(approvalFlag)) {
    addError('MAINNET_APPROVAL_FLAG', 'unexpected-on-testnet');
  }

  const paymentsEnabled = readString(source, 'PAYMENTS_ENABLED');
  let payments = undefined;
  if (paymentsEnabled === undefined || paymentsEnabled === '') {
    addError('PAYMENTS_ENABLED', 'missing');
  } else if (paymentsEnabled === 'true') {
    payments = true;
  } else if (paymentsEnabled === 'false') {
    payments = false;
  } else {
    addError('PAYMENTS_ENABLED', 'invalid');
  }

  for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    const value = readString(source, name);
    if (value === undefined || value === '') addError(name, 'missing');
    else if (isWeakSecret(value)) addError(name, 'weak');
  }

  const databaseUrl = readString(source, 'DATABASE_URL');
  if (databaseUrl === undefined || databaseUrl === '') addError('DATABASE_URL', 'missing');
  else if (!isValidUrl(databaseUrl, POSTGRES_PROTOCOLS)) addError('DATABASE_URL', 'invalid');

  const redisUrl = readString(source, 'REDIS_URL');
  if (redisUrl === undefined || redisUrl === '') addError('REDIS_URL', 'missing');
  else if (!isValidUrl(redisUrl, REDIS_PROTOCOLS)) addError('REDIS_URL', 'invalid');

  const redisToken = readString(source, 'REDIS_TOKEN');
  if (redisToken === undefined || redisToken === '') addError('REDIS_TOKEN', 'missing');
  else if (!isFilled(redisToken)) addError('REDIS_TOKEN', 'invalid');

  for (const name of ['AI_PRIMARY_API_KEY', 'AI_FALLBACK_API_KEY']) {
    const value = readString(source, name);
    if (value === undefined || value === '') addError(name, 'missing');
    else if (!isFilled(value)) addError(name, 'invalid');
  }

  // Optional security-critical secrets: absent or empty is allowed, but a supplied value
  // must be a usable string. Non-string supplied values fail closed.
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'FX_RATE_PROVIDER_API_KEY']) {
    const value = source[name];
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || !isFilled(value)) addError(name, 'invalid');
  }

  if (errors.length > 0) {
    return Object.freeze({ ok: false, errors: Object.freeze(errors) });
  }

  return Object.freeze({
    ok: true,
    config: Object.freeze({
      nodeEnv,
      stellarNetwork: network,
      paymentsEnabled: payments,
      mainnetApproved,
    }),
  });
}

export function formatConfigErrors(errors) {
  return errors.map(({ variable, reason }) => `${variable} (${reason})`).join(', ');
}
