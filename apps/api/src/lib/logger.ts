import type { IncomingMessage, ServerResponse } from 'node:http';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import type { DestinationStream, Logger } from 'pino';
import type { LogLevel, NodeEnv } from '../config/env.ts';

const REDACTED_VALUE = '[Redacted]';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-auth-token"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'headers["x-api-key"]',
  'headers["x-auth-token"]',
  'authorization',
  'cookie',
  'cookies',
  'password',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'sessionToken',
  'idToken',
  'apiKey',
  'api_key',
  'secret',
  'clientSecret',
  'privateKey',
  'recoveryPhrase',
  'mnemonic',
  'seed',
  'signedXdr',
  'signedTxXdr',
  'xdr',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.apiKey',
  '*.secret',
  '*.privateKey',
  '*.recoveryPhrase',
  '*.mnemonic',
  '*.signedXdr',
];

export interface LoggerOptions {
  readonly level: LogLevel;
  readonly nodeEnv: NodeEnv;
  readonly destination?: DestinationStream;
}

export function safeUrlPath(url: string | undefined): string {
  if (url === undefined || url === '') return '/';
  const separator = url.search(/[?#]/u);
  const path = separator === -1 ? url : url.slice(0, separator);
  return path === '' ? '/' : path;
}

function keyParts(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((part) => part !== '');
}

function isSensitiveKey(key: string): boolean {
  const parts = keyParts(key);
  const has = (part: string) => parts.includes(part);

  if (has('authorization')) return true;
  if (has('password') || has('passwords') || has('passwd') || has('passphrase')) return true;
  if (has('cookie') || has('cookies')) return true;
  if (has('session') || has('sessions')) return true;
  if (has('token') || has('tokens')) return true;
  if (has('apikey') || has('apikeys') || (has('api') && (has('key') || has('keys')))) {
    return true;
  }
  if (has('secret') || has('secrets')) return true;
  if (has('private') && (has('key') || has('keys'))) return true;
  if (has('mnemonic') || has('mnemonics')) return true;
  if (
    (has('recovery') && (has('phrase') || has('seed') || has('words') || has('key'))) ||
    has('recoveryphrase')
  ) {
    return true;
  }
  if (has('seed') || has('seeds')) return true;
  if (has('xdr')) return true;
  if (has('jwt')) return true;
  return false;
}

function isPlainRecord(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function redactSensitiveValue(value: unknown, active: WeakSet<object> = new WeakSet()): unknown {
  if (Array.isArray(value)) {
    if (active.has(value)) return '[Circular]';
    active.add(value);
    const redacted = value.map((item) => redactSensitiveValue(item, active));
    active.delete(value);
    return redacted;
  }

  if (value !== null && typeof value === 'object') {
    if (!isPlainRecord(value)) return value;
    if (active.has(value)) return '[Circular]';
    active.add(value);
    const redacted: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      redacted[key] = isSensitiveKey(key) ? REDACTED_VALUE : redactSensitiveValue(nested, active);
    }
    active.delete(value);
    return redacted;
  }

  return value;
}

function redactLogRecord(object: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactSensitiveValue(object);
  return redacted !== null && typeof redacted === 'object' && !Array.isArray(redacted)
    ? (redacted as Record<string, unknown>)
    : object;
}

function redactSerializedLog(line: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return line;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return line;

  const lineEnding = line.endsWith('\r\n') ? '\r\n' : line.endsWith('\n') ? '\n' : '';
  return `${JSON.stringify(redactLogRecord(parsed as Record<string, unknown>))}${lineEnding}`;
}

function safeErrorType(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name;
    if (/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(name)) return name;
  }
  return 'Error';
}

function serializeHttpError(error: unknown, nodeEnv: NodeEnv): Record<string, unknown> {
  const serialized: Record<string, unknown> = { type: safeErrorType(error) };
  if (nodeEnv === 'production') return serialized;

  if (error instanceof Error) {
    serialized.message = error.message;
    if (typeof error.stack === 'string') serialized.stack = error.stack;
  }
  return serialized;
}

export function createLogger({ level, nodeEnv, destination }: LoggerOptions): Logger {
  const options = {
    level,
    base: { service: 'orbitpay-api', environment: nodeEnv },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      log(object: Record<string, unknown>): Record<string, unknown> {
        return redactLogRecord(object);
      },
    },
    hooks: {
      streamWrite: redactSerializedLog,
    },
    serializers: {
      err(error: unknown): Record<string, unknown> {
        return serializeHttpError(error, nodeEnv);
      },
    },
    redact: {
      paths: REDACT_PATHS,
      censor: REDACTED_VALUE,
    },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}

interface RequestWithId extends IncomingMessage {
  requestId?: string;
}

export function createHttpLogger(logger: Logger, nodeEnv: NodeEnv) {
  return pinoHttp({
    logger,
    wrapSerializers: false,
    genReqId(req) {
      return (req as RequestWithId).requestId ?? 'req_unknown';
    },
    customProps(req) {
      const requestId = (req as RequestWithId).requestId;
      return requestId === undefined ? {} : { requestId };
    },
    serializers: {
      req(req: RequestWithId) {
        return {
          id: req.id,
          method: req.method,
          path: safeUrlPath(req.url),
          remoteAddress: req.socket.remoteAddress ?? null,
        };
      },
      res(res: ServerResponse) {
        return { statusCode: res.statusCode };
      },
      err(error: unknown) {
        return serializeHttpError(error, nodeEnv);
      },
    },
  });
}
