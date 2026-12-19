import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';

const SEP53_PREFIX = Buffer.from('Stellar Signed Message:\n', 'utf8');
const STRKEY_ED25519_PUBLIC_KEY_VERSION = 6 << 3;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const CHECKSUM_LENGTH = 2;
const STRKEY_PAYLOAD_LENGTH = 32;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function decodeBase32(value: string): Buffer | null {
  let bits = 0;
  let accumulator = 0;
  const output: number[] = [];
  for (const character of value) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index === -1) return null;
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((accumulator >> bits) & 0xff);
    }
  }
  if (bits !== 0 || output.length === 0) return null;
  return Buffer.from(output);
}

/**
 * Validates a Stellar StrKey Ed25519 public key (G...) without accepting muxed
 * (M...), secret (S...) or contract (C...) addresses.
 */
export function decodeStellarPublicKey(address: string): Buffer | null {
  if (typeof address !== 'string' || !/^G[A-Z2-7]{55}$/u.test(address)) return null;
  const decoded = decodeBase32(address);
  if (decoded === null) return null;
  if (decoded.length !== 1 + STRKEY_PAYLOAD_LENGTH + CHECKSUM_LENGTH) return null;
  if (decoded[0] !== STRKEY_ED25519_PUBLIC_KEY_VERSION) return null;
  const body = decoded.subarray(0, 1 + STRKEY_PAYLOAD_LENGTH);
  const checksum = decoded.readUInt16LE(body.length);
  if (crc16Xmodem(body) !== checksum) return null;
  return Buffer.from(decoded.subarray(1, 1 + STRKEY_PAYLOAD_LENGTH));
}

export function isValidStellarPublicKey(address: unknown): address is string {
  return typeof address === 'string' && decodeStellarPublicKey(address) !== null;
}

/**
 * Decodes and strictly validates a base64 Ed25519 signature. The result must be
 * exactly 64 bytes and must round-trip to the same canonical base64 text.
 */
export function decodeEd25519Signature(value: unknown): Buffer | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > 1024) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(value) || value.length % 4 !== 0) return null;
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 64) return null;
  if (decoded.toString('base64') !== value) return null;
  return decoded;
}

export function sep53MessageHash(message: string): Buffer {
  return createHash('sha256').update(SEP53_PREFIX).update(Buffer.from(message, 'utf8')).digest();
}

/**
 * Verifies a SEP-53 message signature for a Stellar Ed25519 public key.
 * The signature covers SHA-256("Stellar Signed Message:\n" + UTF-8(message)),
 * not the raw message bytes. Any malformed input fails closed.
 */
export function verifySep53Signature(
  message: string,
  signedMessage: unknown,
  publicKey: string,
): boolean {
  const rawPublicKey = decodeStellarPublicKey(publicKey);
  const signature = decodeEd25519Signature(signedMessage);
  if (rawPublicKey === null || signature === null) return false;

  try {
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawPublicKey]),
      format: 'der',
      type: 'spki',
    });
    return verifySignature(null, sep53MessageHash(message), key, signature);
  } catch {
    return false;
  }
}
