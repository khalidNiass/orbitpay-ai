export interface ChallengeMessageInput {
  readonly appOrigin: string;
  readonly address: string;
  readonly networkLabel: string;
  readonly purpose: 'LOGIN';
  readonly nonce: string;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
}

export function buildChallengeMessage(input: ChallengeMessageInput): string {
  let domain = input.appOrigin;
  try {
    domain = new URL(input.appOrigin).host;
  } catch {
    // appOrigin is validated at startup; keep the raw value as a safe fallback.
  }
  return [
    `${domain} wants you to sign in with your Stellar account.`,
    '',
    `Address: ${input.address}`,
    `Network: ${input.networkLabel}`,
    `Purpose: ${input.purpose}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt.toISOString()}`,
    `Expiration: ${input.expiresAt.toISOString()}`,
    '',
    'This request does not move funds.',
  ].join('\n');
}
