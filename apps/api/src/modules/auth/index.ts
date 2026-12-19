export { createAuthService } from './service.ts';
export type {
  AuthChallengeInput,
  AuthChallengeResponse,
  AuthRefreshResult,
  AuthRequestContext,
  AuthService,
  AuthServiceOptions,
  AuthSessionResponse,
  AuthSessionSummary,
  AuthVerifyInput,
  AuthVerifyResult,
  AuthenticatedSession,
} from './service.ts';
export {
  createAuthRouter,
  parseCookies,
  serializeRefreshCookie,
  clearRefreshCookie,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from './router.ts';
export { createPrismaAuthRepository } from './repository.ts';
export { createInMemoryAuthRepository } from './memory-repository.ts';
export { buildChallengeMessage } from './challenge.ts';
export {
  decodeEd25519Signature,
  decodeStellarPublicKey,
  isValidStellarPublicKey,
  sep53MessageHash,
  verifySep53Signature,
} from './signature.ts';
export type {
  AuthRepository,
  AuthSessionRecord,
  AuthUserRecord,
  AuthWalletRecord,
  CreateChallengeInput,
  CreateSessionInput,
  SecurityEventInput,
} from './types.ts';
