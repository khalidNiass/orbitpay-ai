export type SecretKind =
  | 'stellar-secret-seed'
  | 'private-key-pem'
  | 'hex-private-key'
  | 'mnemonic'
  | 'secret-label'
  | 'password-value'
  | 'api-key-value'
  | 'bearer-token'
  | 'jwt'
  | 'provider-key-pattern';

export interface SecretScreenResult {
  readonly detected: boolean;
  readonly kinds: readonly SecretKind[];
}

const PATTERNS: readonly { readonly kind: SecretKind; readonly pattern: RegExp }[] = [
  // Stellar StrKey secret seed: 56 characters starting with S.
  { kind: 'stellar-secret-seed', pattern: /\bS[A-Z2-7]{55}\b/u },
  // PEM-encoded private keys.
  { kind: 'private-key-pem', pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u },
  // A labelled 32-byte hex private key. A bare 64-character hex string is not
  // flagged because it is commonly a transaction hash.
  {
    kind: 'hex-private-key',
    pattern: /\b(?:private|secret)\s+key\s*(?:is\b|[:=]\s*|\s+)(?:0x)?[0-9a-fA-F]{64}\b/iu,
  },
  // Labelled recovery phrase / seed phrase / mnemonic / secret key.
  {
    kind: 'secret-label',
    pattern:
      /\b(?:private|secret)\s+key\b|\b(?:recovery|seed|secret|mnemonic)\s+(?:phrase|words|code)\b|\b(?:recovery|seed|mnemonic)\s*[:=]|\bauthorization\s*:\s*bearer\b/iu,
  },
  // A labelled secret value, for example "my secret is hunter2".
  {
    kind: 'secret-label',
    pattern: /\b(?:my\s+)?secret\s*(?:is\b|[:=])\s*\S+/iu,
  },
  // Password supplied as a value, not a general question about passwords.
  {
    kind: 'password-value',
    pattern: /\b(?:my\s+)?(?:wallet\s+)?(?:password|passphrase)\s*(?:is\b|[:=])\s*\S+/iu,
  },
  // Common space-separated password form, only when the value looks credential-like.
  {
    kind: 'password-value',
    pattern:
      /\b(?:my\s+)?(?:wallet\s+)?(?:password|passphrase)\s+(?!is\b|for\b|to\b|of\b|and\b|or\b|with\b|in\b|on\b|at\b|from\b|reset\b|change\b|manager\b|requirements?\b|policy\b|rules?\b|security\b|help\b|please\b|what\b|how\b)\S*\d\S*/iu,
  },
  {
    kind: 'password-value',
    pattern: /\b(?:my\s+)?secret\s+(?!is\b|to\b|of\b|for\b)\S*\d\S*/iu,
  },
  // API key or access token supplied as a value.
  {
    kind: 'api-key-value',
    pattern: /\b(?:api[\s_-]?key|access[\s_-]?token|secret[\s_-]?token)\s*(?:is|:|=)\s*\S+/iu,
  },
  // Bearer tokens and JWTs.
  { kind: 'bearer-token', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/u },
  {
    kind: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/u,
  },
  // Common provider key prefixes.
  {
    kind: 'provider-key-pattern',
    pattern: /\b(?:AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,})\b/u,
  },
];

// A run of 12 alphabetic 3-10 letter words with no short stop words inside.
// This also finds 24-word phrases (the first 12 words match) and works when a
// phrase is embedded in a message or written in uppercase.
const MNEMONIC_RUN = /(?<![A-Za-z])(?:[A-Za-z]{3,10}[\s,]+){11}[A-Za-z]{3,10}(?![A-Za-z])/u;

export function screenTextForSecrets(text: unknown): SecretScreenResult {
  if (typeof text !== 'string' || text.trim() === '') {
    return { detected: false, kinds: [] };
  }
  const kinds: SecretKind[] = [];
  for (const { kind, pattern } of PATTERNS) {
    if (pattern.test(text) && !kinds.includes(kind)) kinds.push(kind);
  }
  if (MNEMONIC_RUN.test(text) && !kinds.includes('mnemonic')) {
    kinds.push('mnemonic');
  }
  return { detected: kinds.length > 0, kinds: Object.freeze(kinds) };
}

/**
 * Screens a batch of texts (user message, history, tool arguments) for likely
 * secrets. Returns only detector kind names, never the matched content, so the
 * result is safe to use in metadata and logs.
 */
export function screenSecretsForLeaks(
  texts: readonly (string | null | undefined)[],
): SecretScreenResult {
  const kinds: SecretKind[] = [];
  for (const text of texts) {
    const result = screenTextForSecrets(text);
    for (const kind of result.kinds) {
      if (!kinds.includes(kind)) kinds.push(kind);
    }
  }
  return { detected: kinds.length > 0, kinds: Object.freeze(kinds) };
}
