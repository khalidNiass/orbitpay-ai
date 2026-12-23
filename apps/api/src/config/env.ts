import { z } from 'zod';

export const NODE_ENVS = ['development', 'test', 'production'] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export const STELLAR_NETWORKS = ['testnet', 'mainnet'] as const;
export type StellarNetwork = (typeof STELLAR_NETWORKS)[number];

export const LOG_LEVELS = ['info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface RedisConfig {
  readonly url: string;
  readonly token: string;
}

export const AI_PROVIDER_NAMES = ['gemini', 'groq'] as const;
export type AiProviderName = (typeof AI_PROVIDER_NAMES)[number];

// Approved Stage 1 provider/model pairs. Models are fixed in code so configuration
// cannot switch to a different or paid model.
export const APPROVED_AI_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
  groq: 'openai/gpt-oss-20b',
} as const;

export interface AiProviderConfig {
  readonly provider: AiProviderName;
  readonly model: string;
  readonly apiKey: string;
}

export interface AiConfig {
  readonly primary: AiProviderConfig;
  readonly fallback?: AiProviderConfig;
  readonly timeoutMs: number;
  readonly dailyMessageCap: number;
}

export const DEFAULT_AI_TIMEOUT_MS = 20000;
export const DEFAULT_AI_DAILY_MESSAGE_CAP = 100;

export interface AppConfig {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly appOrigin: string;
  readonly stellarNetwork: StellarNetwork;
  readonly mainnetApproved: boolean;
  readonly logLevel: LogLevel;
  /** Number of trusted reverse-proxy hops, or false when no proxy is trusted. */
  readonly trustProxy: number | false;
  readonly databaseUrl: string;
  readonly jwtAccessSecret: string;
  readonly jwtRefreshSecret: string;
  readonly redis?: RedisConfig;
  readonly paymentsEnabled: boolean;
  readonly verificationWindowSeconds: number;
  readonly paymentAssetAllowlist: readonly ('XLM' | 'USDC')[];
  readonly usdcIssuer?: string;
  readonly ai?: AiConfig;
}

export interface ConfigError {
  readonly variable: string;
  readonly reason: string;
}

export interface ConfigParseSuccess {
  readonly ok: true;
  readonly config: AppConfig;
}

export interface ConfigParseFailure {
  readonly ok: false;
  readonly errors: readonly ConfigError[];
}

export type ConfigParseResult = ConfigParseSuccess | ConfigParseFailure;

const nodeEnvSchema = z.enum(NODE_ENVS);
const stellarNetworkSchema = z.enum(STELLAR_NETWORKS);
const logLevelSchema = z.enum(LOG_LEVELS);
const portSchema = z
  .string()
  .regex(/^[1-9]\d{0,4}$/u)
  .transform(Number)
  .refine((value) => value >= 1 && value <= 65535);

function readStringVariable(
  source: Record<string, unknown>,
  name: string,
  required: boolean,
  addError: (variable: string, reason: string) => void,
): string | undefined {
  const raw = source[name];
  if (raw === undefined || raw === '') {
    if (required) addError(name, 'missing');
    return undefined;
  }
  if (typeof raw !== 'string' || raw !== raw.trim()) {
    addError(name, 'invalid');
    return undefined;
  }
  return raw;
}

function isValidAppOrigin(value: string, nodeEnv: NodeEnv | undefined): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.origin !== value) return false;
    if (nodeEnv === 'production' && url.protocol !== 'https:') return false;
    return true;
  } catch {
    return false;
  }
}

// PostgreSQL connection URL policy for Phase 3.2: explicit credentials, a database name
// and required TLS (`sslmode=require`). The Supabase Session Pooler uses one URL for
// runtime and migrations. DIRECT_URL is intentionally not supported.
function isValidDatabaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return false;
    if (url.hostname === '') return false;
    if (url.username === '' || url.password === '') return false;
    if (url.pathname.length <= 1) return false;
    if (url.searchParams.get('sslmode') !== 'require') return false;
    return true;
  } catch {
    return false;
  }
}

function isValidRedisUrl(value: string, nodeEnv: NodeEnv | undefined): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') return false;
    if (url.hostname === '') return false;
    if (nodeEnv === 'production' && url.protocol !== 'rediss:') return false;
    return true;
  } catch {
    return false;
  }
}

// Auth secrets must be at least 32 bytes, must not be padded and must not be a
// repeated single character. Values are never included in error output.
function isStrongSecret(value: string): boolean {
  if (Buffer.byteLength(value, 'utf8') < 32) return false;
  if (value !== value.trim()) return false;
  if (/^(.)\1+$/u.test(value)) return false;
  return true;
}

export function parseConfig(env: unknown = process.env, options: unknown = {}): ConfigParseResult {
  const source =
    env !== null && typeof env === 'object' && !Array.isArray(env)
      ? (env as Record<string, unknown>)
      : {};
  const settings =
    options !== null && typeof options === 'object' && !Array.isArray(options)
      ? (options as Record<string, unknown>)
      : {};
  const errors: ConfigError[] = [];
  const addError = (variable: string, reason: string) => {
    errors.push(Object.freeze({ variable, reason }));
  };

  const nodeEnvValue = readStringVariable(source, 'NODE_ENV', true, addError);
  const nodeEnvParsed =
    nodeEnvValue === undefined ? undefined : nodeEnvSchema.safeParse(nodeEnvValue);
  const nodeEnv = nodeEnvParsed?.success ? nodeEnvParsed.data : undefined;
  if (nodeEnvValue !== undefined && !nodeEnvParsed?.success) addError('NODE_ENV', 'invalid');

  const portValue = readStringVariable(source, 'PORT', false, addError);
  let port = 4000;
  if (portValue !== undefined) {
    const parsed = portSchema.safeParse(portValue);
    if (parsed.success) port = parsed.data;
    else addError('PORT', 'invalid');
  }

  const appOriginValue = readStringVariable(source, 'APP_ORIGIN', true, addError);
  const appOrigin =
    appOriginValue !== undefined && isValidAppOrigin(appOriginValue, nodeEnv)
      ? appOriginValue
      : undefined;
  if (appOriginValue !== undefined && appOrigin === undefined) addError('APP_ORIGIN', 'invalid');

  const logLevelValue = readStringVariable(source, 'LOG_LEVEL', false, addError);
  let logLevel: LogLevel = 'info';
  if (logLevelValue !== undefined) {
    const parsed = logLevelSchema.safeParse(logLevelValue);
    if (parsed.success) logLevel = parsed.data;
    else addError('LOG_LEVEL', 'invalid');
  }

  // Reverse-proxy trust. Express must never trust every proxy (true), because a
  // client could then spoof X-Forwarded-For and bypass per-IP rate limits. Only an
  // explicit hop count from 1 to 10 is accepted. Development and test default to
  // false. Production fails closed when the value is absent or invalid.
  let trustProxy: number | false = false;
  const trustProxyRaw = source.TRUST_PROXY;
  const trustProxyDisabled =
    trustProxyRaw === undefined || trustProxyRaw === '' || trustProxyRaw === 'false';
  if (trustProxyDisabled) {
    if (nodeEnv === 'production') addError('TRUST_PROXY', 'missing');
  } else if (
    typeof trustProxyRaw !== 'string' ||
    !/^[1-9]\d?$/u.test(trustProxyRaw) ||
    Number(trustProxyRaw) > 10
  ) {
    addError('TRUST_PROXY', 'invalid');
  } else {
    trustProxy = Number(trustProxyRaw);
  }

  const networkValue = readStringVariable(source, 'STELLAR_NETWORK', true, addError);
  const networkParsed =
    networkValue === undefined ? undefined : stellarNetworkSchema.safeParse(networkValue);
  const stellarNetwork = networkParsed?.success ? networkParsed.data : undefined;
  if (networkValue !== undefined && !networkParsed?.success) {
    addError('STELLAR_NETWORK', 'invalid');
  }

  const databaseUrlValue = readStringVariable(source, 'DATABASE_URL', true, addError);
  let databaseUrl: string | undefined;
  if (databaseUrlValue !== undefined) {
    if (isValidDatabaseUrl(databaseUrlValue)) databaseUrl = databaseUrlValue;
    else addError('DATABASE_URL', 'invalid');
  }

  const jwtAccessSecretValue = readStringVariable(source, 'JWT_ACCESS_SECRET', true, addError);
  let jwtAccessSecret: string | undefined;
  if (jwtAccessSecretValue !== undefined) {
    if (isStrongSecret(jwtAccessSecretValue)) jwtAccessSecret = jwtAccessSecretValue;
    else addError('JWT_ACCESS_SECRET', 'weak');
  }

  const jwtRefreshSecretValue = readStringVariable(source, 'JWT_REFRESH_SECRET', true, addError);
  let jwtRefreshSecret: string | undefined;
  if (jwtRefreshSecretValue !== undefined) {
    if (isStrongSecret(jwtRefreshSecretValue)) jwtRefreshSecret = jwtRefreshSecretValue;
    else addError('JWT_REFRESH_SECRET', 'weak');
  }
  if (
    jwtAccessSecret !== undefined &&
    jwtRefreshSecret !== undefined &&
    jwtAccessSecret === jwtRefreshSecret
  ) {
    addError('JWT_REFRESH_SECRET', 'invalid');
  }

  // Redis is optional at startup for availability. When it is absent or unavailable,
  // readiness reports degraded and rate limiting fails closed. A partial pair is invalid.
  const redisUrlValue = readStringVariable(source, 'REDIS_URL', false, addError);
  const redisTokenValue = readStringVariable(source, 'REDIS_TOKEN', false, addError);
  let redis: RedisConfig | undefined;
  if (redisUrlValue !== undefined || redisTokenValue !== undefined) {
    const urlInvalid = errors.some((error) => error.variable === 'REDIS_URL');
    const tokenInvalid = errors.some((error) => error.variable === 'REDIS_TOKEN');
    if (redisUrlValue === undefined) {
      if (!urlInvalid) addError('REDIS_URL', 'missing');
    } else if (!isValidRedisUrl(redisUrlValue, nodeEnv)) {
      addError('REDIS_URL', 'invalid');
    }
    if (redisTokenValue === undefined) {
      if (!tokenInvalid) addError('REDIS_TOKEN', 'missing');
    }
    if (
      redisUrlValue !== undefined &&
      redisTokenValue !== undefined &&
      isValidRedisUrl(redisUrlValue, nodeEnv)
    ) {
      redis = Object.freeze({ url: redisUrlValue, token: redisTokenValue });
    }
  }

  // Payments fail closed when the kill switch is missing, invalid or unreadable.
  let paymentsEnabled = false;
  const paymentsEnabledRaw = source.PAYMENTS_ENABLED;
  if (paymentsEnabledRaw === 'true') {
    paymentsEnabled = true;
  } else if (
    paymentsEnabledRaw !== undefined &&
    paymentsEnabledRaw !== '' &&
    paymentsEnabledRaw !== 'false'
  ) {
    addError('PAYMENTS_ENABLED', 'invalid');
  }

  const windowRaw = readStringVariable(
    source,
    'STELLAR_VERIFICATION_WINDOW_SECONDS',
    false,
    addError,
  );
  let verificationWindowSeconds = 60;
  if (windowRaw !== undefined) {
    if (/^[1-9]\d{0,3}$/u.test(windowRaw)) {
      const parsedWindow = Number(windowRaw);
      if (parsedWindow >= 1 && parsedWindow <= 600) verificationWindowSeconds = parsedWindow;
      else addError('STELLAR_VERIFICATION_WINDOW_SECONDS', 'invalid');
    } else {
      addError('STELLAR_VERIFICATION_WINDOW_SECONDS', 'invalid');
    }
  }

  const allowlistRaw = readStringVariable(source, 'STELLAR_ASSET_ALLOWLIST', false, addError);
  const paymentAssetAllowlist: ('XLM' | 'USDC')[] = [];
  if (allowlistRaw !== undefined) {
    for (const token of allowlistRaw.split(',').map((part) => part.trim().toUpperCase())) {
      if (token === 'XLM' || token === 'USDC') {
        if (!paymentAssetAllowlist.includes(token)) paymentAssetAllowlist.push(token);
      } else {
        addError('STELLAR_ASSET_ALLOWLIST', 'invalid');
      }
    }
  }
  if (!paymentAssetAllowlist.includes('XLM')) paymentAssetAllowlist.unshift('XLM');

  const usdcIssuerRaw = readStringVariable(source, 'USDC_ASSET_ISSUER', false, addError);

  // AI configuration is optional at startup. When no provider is configured the
  // API remains operational and AI requests fail with AI_UNAVAILABLE. A partial or
  // malformed provider pair fails validation; keys are never included in errors.
  const aiPrimaryProviderRaw = readStringVariable(source, 'AI_PRIMARY_PROVIDER', false, addError);
  const aiPrimaryKeyRaw = readStringVariable(source, 'AI_PRIMARY_API_KEY', false, addError);
  const aiFallbackProviderRaw = readStringVariable(source, 'AI_FALLBACK_PROVIDER', false, addError);
  const aiFallbackKeyRaw = readStringVariable(source, 'AI_FALLBACK_API_KEY', false, addError);
  const hasAiError = (variable: string) => errors.some((error) => error.variable === variable);
  const anyAiProviderVariable =
    aiPrimaryProviderRaw !== undefined ||
    aiPrimaryKeyRaw !== undefined ||
    aiFallbackProviderRaw !== undefined ||
    aiFallbackKeyRaw !== undefined ||
    hasAiError('AI_PRIMARY_PROVIDER') ||
    hasAiError('AI_PRIMARY_API_KEY') ||
    hasAiError('AI_FALLBACK_PROVIDER') ||
    hasAiError('AI_FALLBACK_API_KEY');

  let primaryAiProvider: AiProviderConfig | undefined;
  if (anyAiProviderVariable) {
    let primaryValid = true;
    if (aiPrimaryProviderRaw === undefined) {
      if (!hasAiError('AI_PRIMARY_PROVIDER')) addError('AI_PRIMARY_PROVIDER', 'missing');
      primaryValid = false;
    } else if (aiPrimaryProviderRaw !== 'gemini') {
      addError('AI_PRIMARY_PROVIDER', 'invalid');
      primaryValid = false;
    }
    if (aiPrimaryKeyRaw === undefined) {
      if (!hasAiError('AI_PRIMARY_API_KEY')) addError('AI_PRIMARY_API_KEY', 'missing');
      primaryValid = false;
    }
    if (primaryValid && aiPrimaryProviderRaw !== undefined && aiPrimaryKeyRaw !== undefined) {
      primaryAiProvider = Object.freeze({
        provider: 'gemini',
        model: APPROVED_AI_MODELS.gemini,
        apiKey: aiPrimaryKeyRaw,
      });
    }
  }

  let fallbackAiProvider: AiProviderConfig | undefined;
  if (aiFallbackProviderRaw !== undefined || aiFallbackKeyRaw !== undefined) {
    let fallbackValid = true;
    if (aiFallbackProviderRaw === undefined) {
      if (!hasAiError('AI_FALLBACK_PROVIDER')) addError('AI_FALLBACK_PROVIDER', 'missing');
      fallbackValid = false;
    } else if (aiFallbackProviderRaw !== 'groq') {
      addError('AI_FALLBACK_PROVIDER', 'invalid');
      fallbackValid = false;
    }
    if (aiFallbackKeyRaw === undefined) {
      if (!hasAiError('AI_FALLBACK_API_KEY')) addError('AI_FALLBACK_API_KEY', 'missing');
      fallbackValid = false;
    }
    if (fallbackValid && aiFallbackProviderRaw !== undefined && aiFallbackKeyRaw !== undefined) {
      fallbackAiProvider = Object.freeze({
        provider: 'groq',
        model: APPROVED_AI_MODELS.groq,
        apiKey: aiFallbackKeyRaw,
      });
    }
  }

  const aiTimeoutRaw = readStringVariable(source, 'AI_TIMEOUT_MS', false, addError);
  let aiTimeoutMs = DEFAULT_AI_TIMEOUT_MS;
  if (aiTimeoutRaw !== undefined) {
    if (/^[1-9]\d{0,5}$/u.test(aiTimeoutRaw)) {
      const parsedTimeout = Number(aiTimeoutRaw);
      if (parsedTimeout >= 1000 && parsedTimeout <= 60000) aiTimeoutMs = parsedTimeout;
      else addError('AI_TIMEOUT_MS', 'invalid');
    } else {
      addError('AI_TIMEOUT_MS', 'invalid');
    }
  }

  const aiDailyCapRaw = readStringVariable(source, 'AI_DAILY_MESSAGE_CAP', false, addError);
  let aiDailyMessageCap = DEFAULT_AI_DAILY_MESSAGE_CAP;
  if (aiDailyCapRaw !== undefined) {
    if (/^[1-9]\d{0,5}$/u.test(aiDailyCapRaw)) {
      const parsedCap = Number(aiDailyCapRaw);
      if (parsedCap >= 1 && parsedCap <= 10000) aiDailyMessageCap = parsedCap;
      else addError('AI_DAILY_MESSAGE_CAP', 'invalid');
    } else {
      addError('AI_DAILY_MESSAGE_CAP', 'invalid');
    }
  }

  let ai: AiConfig | undefined;
  if (primaryAiProvider !== undefined) {
    ai = Object.freeze({
      primary: primaryAiProvider,
      ...(fallbackAiProvider === undefined ? {} : { fallback: fallbackAiProvider }),
      timeoutMs: aiTimeoutMs,
      dailyMessageCap: aiDailyMessageCap,
    });
  }

  let mainnetApproved = false;
  const rawApprovalFlag = source.MAINNET_APPROVAL_FLAG;
  if (stellarNetwork === 'mainnet') {
    // Mainnet stays disabled unless an exact approved operator value is configured.
    if (rawApprovalFlag === undefined || rawApprovalFlag === '') {
      addError('MAINNET_APPROVAL_FLAG', 'missing');
    } else if (typeof rawApprovalFlag !== 'string') {
      addError('MAINNET_APPROVAL_FLAG', 'missing');
    } else {
      const approvedFlag = settings.approvedMainnetFlag;
      if (typeof approvedFlag !== 'string' || approvedFlag === '') {
        addError('MAINNET_APPROVAL_FLAG', 'mainnet-gate-not-configured');
      } else if (rawApprovalFlag !== approvedFlag) {
        addError('MAINNET_APPROVAL_FLAG', 'invalid');
      } else {
        mainnetApproved = true;
      }
    }
  } else if (stellarNetwork === 'testnet') {
    if (typeof rawApprovalFlag === 'string' && rawApprovalFlag.trim() !== '') {
      addError('MAINNET_APPROVAL_FLAG', 'unexpected-on-testnet');
    } else if (
      rawApprovalFlag !== undefined &&
      rawApprovalFlag !== '' &&
      typeof rawApprovalFlag !== 'string'
    ) {
      addError('MAINNET_APPROVAL_FLAG', 'invalid');
    }
  }

  if (errors.length > 0) {
    return Object.freeze({ ok: false, errors: Object.freeze(errors) });
  }
  if (
    nodeEnv === undefined ||
    appOrigin === undefined ||
    stellarNetwork === undefined ||
    databaseUrl === undefined ||
    jwtAccessSecret === undefined ||
    jwtRefreshSecret === undefined
  ) {
    return Object.freeze({
      ok: false,
      errors: Object.freeze([Object.freeze({ variable: 'CONFIG', reason: 'invalid' })]),
    });
  }

  return Object.freeze({
    ok: true,
    config: Object.freeze({
      nodeEnv,
      port,
      appOrigin,
      stellarNetwork,
      mainnetApproved,
      logLevel,
      trustProxy,
      databaseUrl,
      jwtAccessSecret,
      jwtRefreshSecret,
      paymentsEnabled,
      verificationWindowSeconds,
      paymentAssetAllowlist: Object.freeze(paymentAssetAllowlist),
      ...(usdcIssuerRaw === undefined ? {} : { usdcIssuer: usdcIssuerRaw }),
      ...(redis === undefined ? {} : { redis }),
      ...(ai === undefined ? {} : { ai }),
    }),
  });
}

export function formatConfigErrors(errors: readonly ConfigError[]): string {
  return errors.map(({ variable, reason }) => `${variable} (${reason})`).join(', ');
}
