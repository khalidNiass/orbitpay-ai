import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon } from '@stellar/stellar-sdk';
import {
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  signMessage,
  signTransaction,
} from '@stellar/varial-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { TESTNET_NETWORK_PASSPHRASE } from '../lib/stellar/network';
import { useWalletStore } from '../stores/walletStore';
import { MAINNET, SECOND_ADDRESS, TESTNET, TEST_ADDRESS, makeSession } from '../test/authMocks';

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedSignMessage = vi.mocked(signMessage);
const mockedSignTransaction = vi.mocked(signTransaction);

const INTENT_ID = '22222222-2222-4222-8222-222222222222';
const TX_HASH = 'b'.repeat(64);
const DEFAULT_LIMITS = {
  maxPerTransaction: '100.0000000',
  dailyLimit: '500.0000000',
  remainingToday: '500.0000000',
};

interface Reply {
  readonly status: number;
  readonly body?: unknown;
}

interface PaymentCall {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
  readonly rawBody: string | null;
  readonly idempotencyKey: string | null;
  readonly authorization: string | null;
}

type Handler = (call: PaymentCall) => Reply | Promise<Reply>;

interface PaymentApiHandlers {
  readonly options?: Handler;
  readonly prepare?: Handler;
  readonly authorize?: Handler;
  readonly reject?: Handler;
  readonly signed?: Handler;
  readonly submitted?: Handler;
  readonly verify?: Handler;
  readonly horizon?: Handler;
  readonly refresh?: Handler;
  readonly logout?: Handler;
}

function futureIso(offsetMs = 5 * 60 * 1000): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function normalizeAmount(value: string): string {
  const trimmed = value.trim();
  const match = /^(\d+)(?:\.(\d{0,7}))?$/u.exec(trimmed);
  if (!match) throw new Error(`Unexpected amount in test: ${value}`);
  const whole = BigInt(match[1] ?? '0');
  const fraction = ((match[2] ?? '') + '0000000').slice(0, 7);
  return `${whole}.${fraction}`;
}

function toStroops(normalized: string): bigint {
  const [whole = '0', fraction = ''] = normalized.split('.');
  return BigInt(whole) * 10_000_000n + BigInt(fraction);
}

function fromStroops(stroops: bigint): string {
  return `${stroops / 10_000_000n}.${(stroops % 10_000_000n).toString().padStart(7, '0')}`;
}

function makeIntent(overrides: Record<string, unknown> = {}) {
  return {
    id: INTENT_ID,
    status: 'PREPARED',
    network: 'testnet' as const,
    sourceAddress: TEST_ADDRESS,
    recipientAddress: SECOND_ADDRESS,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '1.0000000',
    feeStroops: 100,
    feeXlm: '0.0000100',
    totalDebit: '1.0000100 XLM',
    sequence: null,
    createdAt: '2026-12-18T00:00:00.000Z',
    expiresAt: futureIso(),
    authorizationExpiresAt: null,
    txMaxTime: null,
    txHash: null,
    failureReason: null,
    warnings: [
      {
        code: 'DEFAULT_LIMIT_APPLIED',
        severity: 'INFO',
        message: 'Default Phase 7 spending limits were applied to this asset.',
      },
    ],
    explorerUrl: null,
    verifiedLedger: null,
    ...overrides,
  };
}

function prepareReply(body: { recipient?: string; assetCode?: string; amount?: string }): Reply {
  const assetCode = body.assetCode ?? 'XLM';
  const amount = normalizeAmount(body.amount ?? '1');
  const stroops = toStroops(amount);
  const totalDebit =
    assetCode === 'XLM' ? `${fromStroops(stroops + 100n)} XLM` : `${amount} USDC + 0.0000100 XLM`;
  return {
    status: 201,
    body: {
      intent: makeIntent({
        recipientAddress: body.recipient ?? SECOND_ADDRESS,
        assetCode,
        amount,
        feeStroops: 100,
        feeXlm: '0.0000100',
        totalDebit,
      }),
      limits: DEFAULT_LIMITS,
      expiresAt: futureIso(),
    },
  };
}

function makeVerify(
  status: string,
  overrides: Record<string, unknown> = {},
): {
  status: string;
  txHash: string;
  ledger: number | null;
  explorerUrl: string | null;
  intent: ReturnType<typeof makeIntent>;
} {
  const succeeded = status === 'SUCCESSFUL';
  const explorerUrl = succeeded ? `https://stellar.expert/explorer/testnet/tx/${TX_HASH}` : null;
  const intent = makeIntent({
    status,
    txHash: TX_HASH,
    explorerUrl,
    verifiedLedger: succeeded ? 999 : null,
    failureReason: status === 'FAILED' ? 'LEDGER_FAILED' : null,
    resolvedAt: todayIso(),
    ...(status === 'FAILED' ? { failureReason: 'LEDGER_FAILED' } : {}),
    ...overrides,
  });
  return {
    status,
    txHash: TX_HASH,
    ledger: succeeded ? 999 : null,
    explorerUrl,
    intent,
  };
}

function todayIso(): string {
  return '2026-12-18T00:01:00.000Z';
}

function mockPaymentApi(handlers: PaymentApiHandlers = {}) {
  const calls: PaymentCall[] = [];
  let currentIntent: Record<string, unknown> | null = null;

  const defaultOptions: Handler = () => ({
    status: 200,
    body: {
      network: 'testnet',
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      paymentsEnabled: true,
      assets: [{ code: 'XLM', issuer: null, assetKey: 'XLM' }],
      usdcProblem: 'not_approved',
    },
  });
  const defaultPrepare: Handler = (call) => {
    const reply = prepareReply(
      call.body as { recipient?: string; assetCode?: string; amount?: string },
    );
    const body = reply.body as { intent: Record<string, unknown> };
    currentIntent = body.intent;
    return reply;
  };
  const defaultAuthorize: Handler = () => {
    const authMax = futureIso();
    currentIntent = {
      ...(currentIntent ?? makeIntent()),
      status: 'AWAITING_APPROVAL',
      sequence: '1',
      authorizationExpiresAt: authMax,
      txMaxTime: authMax,
    };
    return {
      status: 200,
      body: {
        authorizationExpiresAt: authMax,
        txMaxTime: authMax,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        baseFeeStroops: 100,
        sequence: '1',
        intent: currentIntent,
      },
    };
  };
  const defaultSigned: Handler = () => {
    const authMax = futureIso();
    currentIntent = {
      ...(currentIntent ?? makeIntent()),
      status: 'SIGNED',
      txHash: TX_HASH,
      txMaxTime: authMax,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
    };
    return { status: 200, body: { intent: currentIntent } };
  };
  const defaultSubmitted: Handler = () => ({ status: 200, body: makeVerify('SUCCESSFUL') });
  const defaultVerify: Handler = () => ({ status: 200, body: makeVerify('SUCCESSFUL') });
  const defaultHorizon: Handler = () => ({ status: 200, body: { hash: TX_HASH, ledger: 999 } });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    let body: unknown;
    const rawBody = typeof init?.body === 'string' ? init.body : null;
    if (rawBody !== null) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    const call: PaymentCall = {
      path,
      method,
      body,
      rawBody,
      idempotencyKey: headers.get('Idempotency-Key'),
      authorization: headers.get('Authorization'),
    };
    calls.push(call);

    const respond = (reply: Reply): Response =>
      new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: reply.body === undefined ? {} : { 'Content-Type': 'application/json' },
      });

    if (path === '/api/v1/auth/refresh') {
      const reply = await (handlers.refresh ?? (() => ({ status: 200, body: makeSession() })))(
        call,
      );
      return respond(reply);
    }
    if (path === '/api/v1/auth/logout') {
      const reply = await (handlers.logout ?? (() => ({ status: 204 })))(call);
      return respond(reply);
    }
    if (path === '/api/v1/payments/options') {
      return respond(await (handlers.options ?? defaultOptions)(call));
    }
    if (path === '/api/v1/payments/intents' && method === 'POST') {
      return respond(await (handlers.prepare ?? defaultPrepare)(call));
    }
    const actionMatch =
      /^\/api\/v1\/payments\/intents\/[^/]+\/(authorize|reject|signed|submitted|verify)$/u.exec(
        path,
      );
    if (actionMatch) {
      const action = actionMatch[1];
      if (action === 'authorize') {
        return respond(await (handlers.authorize ?? defaultAuthorize)(call));
      }
      if (action === 'reject') {
        return respond(
          await (
            handlers.reject ??
            (() => ({ status: 200, body: { intent: makeIntent({ status: 'REJECTED_BY_USER' }) } }))
          )(call),
        );
      }
      if (action === 'signed') {
        return respond(await (handlers.signed ?? defaultSigned)(call));
      }
      if (action === 'submitted') {
        return respond(await (handlers.submitted ?? defaultSubmitted)(call));
      }
      if (action === 'verify') {
        return respond(await (handlers.verify ?? defaultVerify)(call));
      }
    }
    if (path === '/transactions' && url.startsWith('https://horizon-testnet.stellar.org')) {
      return respond(await (handlers.horizon ?? defaultHorizon)(call));
    }
    return respond({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'No test route.' } },
    });
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

function accountWith(balances: readonly { asset_type: string; balance: string }[]): never {
  return {
    subentry_count: 0,
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: balances.map((line) =>
      line.asset_type === 'native' ? { selling_liabilities: '0.0000000', ...line } : line,
    ),
  } as never;
}

function renderSendPage(): HTMLElement {
  window.history.pushState({}, '', '/send');
  render(<App />);
  return screen.getByRole('main');
}

async function openForm(handlers: PaymentApiHandlers = {}) {
  const api = mockPaymentApi(handlers);
  const main = renderSendPage();
  await within(main).findByRole('heading', { name: 'Payment details' });
  return { main, api, user: userEvent.setup() };
}

async function fillValidForm(
  main: HTMLElement,
  user: ReturnType<typeof userEvent.setup>,
  options: { recipient?: string; amount?: string } = {},
) {
  const recipient = within(main).getByLabelText('Recipient Stellar address');
  const amount = within(main).getByLabelText('Amount');
  await user.clear(recipient);
  await user.type(recipient, options.recipient ?? SECOND_ADDRESS);
  await user.clear(amount);
  await user.type(amount, options.amount ?? '1');
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: true });
  mockedGetAddress.mockResolvedValue({ address: TEST_ADDRESS });
  mockedGetNetwork.mockResolvedValue(TESTNET);
  mockedSignMessage.mockResolvedValue({
    signedMessage: 'A'.repeat(88),
    signerAddress: TEST_ADDRESS,
  });
  mockedSignTransaction.mockResolvedValue({
    signedTxXdr: 'signed-xdr',
    signerAddress: TEST_ADDRESS,
  });
  vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
    accountWith([{ asset_type: 'native', balance: '100.0000000' }]) as never,
  );
});

describe('Send Payment page', () => {
  it('requires an authenticated wallet and shows the sign-in gate when no valid session exists', async () => {
    mockPaymentApi({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    const main = renderSendPage();

    expect(
      await within(main).findByRole('heading', { name: 'Sign in to send payments' }),
    ).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Sign in with wallet' })).toBeInTheDocument();
    expect(
      within(main).queryByRole('heading', { name: 'Payment details' }),
    ).not.toBeInTheDocument();
  });

  it('shows the connect gate when Freighter is not authorized', async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: false });
    mockedGetAddress.mockResolvedValue({ address: '' });
    mockPaymentApi();
    const main = renderSendPage();

    expect(
      await within(main).findByRole('heading', { name: 'Connect a verified Testnet wallet' }),
    ).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Connect Freighter' })).toBeInTheDocument();
  });

  it('validates recipient and amount precision before calling the server', async () => {
    const { main, api, user } = await openForm();

    await user.type(within(main).getByLabelText('Recipient Stellar address'), 'not-an-address');
    await user.type(within(main).getByLabelText('Amount'), '0');
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));

    expect(
      await within(main).findByText('Enter a valid Stellar public address.'),
    ).toBeInTheDocument();
    expect(
      within(main).getByText('Enter a positive amount with up to 7 decimal places.'),
    ).toBeInTheDocument();
    expect(api.calls.filter((call) => call.path === '/api/v1/payments/intents')).toHaveLength(0);

    await user.clear(within(main).getByLabelText('Recipient Stellar address'));
    await user.type(within(main).getByLabelText('Recipient Stellar address'), SECOND_ADDRESS);
    await user.clear(within(main).getByLabelText('Amount'));
    await user.type(within(main).getByLabelText('Amount'), '1.12345678');
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));

    expect(
      await within(main).findByText('Enter a positive amount with up to 7 decimal places.'),
    ).toBeInTheDocument();
    expect(api.calls.filter((call) => call.path === '/api/v1/payments/intents')).toHaveLength(0);
  });

  it('rejects an amount above the available balance before preparing a payment', async () => {
    const { main, api, user } = await openForm();
    await fillValidForm(main, user, { amount: '150' });
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));

    expect(
      await within(main).findByText('The amount exceeds your available balance.'),
    ).toBeInTheDocument();
    expect(api.calls.filter((call) => call.path === '/api/v1/payments/intents')).toHaveLength(0);
    expect(within(main).queryByRole('heading', { name: 'Review payment' })).not.toBeInTheDocument();
  });

  it('shows spendable XLM as available and rejects an amount above it', async () => {
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
      accountWith([{ asset_type: 'native', balance: '5.0000000' }]) as never,
    );
    const { main, api, user } = await openForm();
    expect(await within(main).findAllByText('4.0000000')).not.toHaveLength(0);

    await fillValidForm(main, user, { amount: '4.0000001' });
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    expect(
      await within(main).findByText('The amount exceeds your available balance.'),
    ).toBeInTheDocument();
    expect(api.calls.filter((call) => call.path === '/api/v1/payments/intents')).toHaveLength(0);

    await user.clear(within(main).getByLabelText('Amount'));
    await user.type(within(main).getByLabelText('Amount'), '3.9999900');
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    expect(
      await within(main).findByRole('heading', { name: 'Review payment' }),
    ).toBeInTheDocument();
  });

  it.each([
    {
      name: 'fee estimation failure',
      code: 'NETWORK_UNAVAILABLE',
      status: 503,
      message: 'The network fee could not be estimated. No payment was prepared.',
    },
    {
      name: 'spending limit rejection',
      code: 'LIMIT_EXCEEDED',
      status: 403,
      message: 'This payment exceeds your spending limit.',
    },
    {
      name: 'unsupported asset rejection',
      code: 'UNSUPPORTED_ASSET',
      status: 400,
      message: 'This asset is not available for payments.',
    },
  ])(
    'shows the server rejection for $name without entering review',
    async ({ code, status, message }) => {
      const { main, user } = await openForm({
        prepare: () => ({ status, body: { error: { code, message: 'Server rejection.' } } }),
      });
      await fillValidForm(main, user);
      await user.click(within(main).getByRole('button', { name: 'Review payment' }));

      expect(await within(main).findByText(message)).toBeInTheDocument();
      expect(within(main).getByRole('button', { name: 'Review payment' })).toBeInTheDocument();
      expect(
        within(main).queryByRole('heading', { name: 'Review payment' }),
      ).not.toBeInTheDocument();
      expect(mockedSignTransaction).not.toHaveBeenCalled();
    },
  );

  it('requires review before signing then broadcasts only the wallet-signed transaction and verifies success', async () => {
    const { main, api, user } = await openForm();
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));

    expect(
      await within(main).findByRole('heading', { name: 'Review payment' }),
    ).toBeInTheDocument();
    expect(mockedSignTransaction).not.toHaveBeenCalled();
    expect(within(main).getByText(SECOND_ADDRESS)).toBeInTheDocument();
    expect(within(main).getByText('1.0000000 XLM')).toBeInTheDocument();
    expect(within(main).getByText('0.0000100 XLM')).toBeInTheDocument();
    expect(within(main).getAllByText('1.0000100 XLM').length).toBeGreaterThanOrEqual(1);
    expect(within(main).getByText('Maximum per transaction')).toBeInTheDocument();
    const prepareCall = api.calls.find((call) => call.path === '/api/v1/payments/intents');
    expect(prepareCall?.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(prepareCall?.authorization).toBe('Bearer access-token-1');

    const confirmButton = within(main).getByRole('button', {
      name: 'Confirm and sign in Freighter',
    });
    await user.dblClick(confirmButton);

    expect(
      await within(main).findByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).toBeInTheDocument();
    const authorizeCalls = api.calls.filter((call) => call.path.endsWith('/authorize'));
    expect(authorizeCalls).toHaveLength(1);
    expect(mockedSignTransaction).toHaveBeenCalledTimes(1);
    expect(mockedSignTransaction).toHaveBeenCalledWith(expect.any(String), {
      address: TEST_ADDRESS,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    const signedCall = api.calls.find((call) => call.path.endsWith('/signed'));
    expect(signedCall?.body).toEqual({ signedXdr: 'signed-xdr' });
    const horizonCall = api.calls.find((call) => call.path === '/transactions');
    expect(horizonCall?.rawBody).toContain('tx=signed-xdr');
    const submittedCall = api.calls.find((call) => call.path.endsWith('/submitted'));
    expect(submittedCall?.body).toEqual({ txHash: TX_HASH, outcomeHint: 'ACCEPTED' });
    expect(within(main).getByText(TX_HASH)).toBeInTheDocument();
    const explorerLink = within(main).getByRole('link', { name: 'View on Stellar Explorer' });
    expect(explorerLink).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
    );
    expect(explorerLink).toHaveAttribute('target', '_blank');
    expect(explorerLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(main).getByRole('button', { name: 'Copy transaction hash' })).toBeInTheDocument();
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(
      within(toastRegion).getByText('Payment verified on Stellar Testnet'),
    ).toBeInTheDocument();
  });

  it('reuses the same idempotency key when a failed prepare is retried with the same details', async () => {
    let attempts = 0;
    const { main, api, user } = await openForm({
      prepare: (call) => {
        attempts += 1;
        if (attempts === 1) {
          return {
            status: 503,
            body: { error: { code: 'NETWORK_UNAVAILABLE', message: 'Down.' } },
          };
        }
        return prepareReply(call.body as { recipient: string; assetCode: string; amount: string });
      },
    });
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    expect(
      await within(main).findByText(
        'The network fee could not be estimated. No payment was prepared.',
      ),
    ).toBeInTheDocument();

    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    expect(
      await within(main).findByRole('heading', { name: 'Review payment' }),
    ).toBeInTheDocument();
    const prepareCalls = api.calls.filter((call) => call.path === '/api/v1/payments/intents');
    expect(prepareCalls).toHaveLength(2);
    expect(prepareCalls[0]?.idempotencyKey).toBe(prepareCalls[1]?.idempotencyKey);
    expect(prepareCalls[0]?.idempotencyKey).not.toBeNull();
  });

  it('handles wallet signing rejection without broadcasting and releases the intent', async () => {
    mockedSignTransaction.mockResolvedValue({
      signedTxXdr: '',
      signerAddress: '',
      error: { code: -4, message: 'User rejected the request.' },
    });
    const { main, api, user } = await openForm();
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    await within(main).findByRole('heading', { name: 'Review payment' });
    await user.click(within(main).getByRole('button', { name: 'Confirm and sign in Freighter' }));

    expect(await within(main).findByText('Wallet signing request rejected')).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/reject'))).toBe(true);
    expect(api.calls.some((call) => call.path.endsWith('/signed'))).toBe(false);
    expect(api.calls.some((call) => call.path === '/transactions')).toBe(false);
    expect(within(main).getByRole('heading', { name: 'Payment details' })).toBeInTheDocument();
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(
      within(toastRegion).getByText('Wallet signing was rejected. Nothing was broadcast.'),
    ).toBeInTheDocument();
  });

  it('blocks signing and broadcasting when the wallet switches to Mainnet before confirmation', async () => {
    const { main, api, user } = await openForm();
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    await within(main).findByRole('heading', { name: 'Review payment' });
    mockedGetNetwork.mockResolvedValue(MAINNET);
    await user.click(within(main).getByRole('button', { name: 'Confirm and sign in Freighter' }));

    expect(await within(main).findByText('Network mismatch')).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/reject'))).toBe(true);
    expect(mockedSignTransaction).not.toHaveBeenCalled();
    expect(api.calls.some((call) => call.path.endsWith('/signed'))).toBe(false);
    expect(api.calls.some((call) => call.path === '/transactions')).toBe(false);
  });

  it('shows broadcast failure without claiming success and keeps verification pending', async () => {
    const { main, api, user } = await openForm({
      horizon: () => ({
        status: 400,
        body: { extras: { result_codes: { transaction: 'tx_bad_seq' } } },
      }),
      submitted: () => ({ status: 200, body: makeVerify('PENDING_VERIFICATION') }),
    });
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    await within(main).findByRole('heading', { name: 'Review payment' });
    await user.click(within(main).getByRole('button', { name: 'Confirm and sign in Freighter' }));

    expect(
      await within(main).findByRole('heading', { name: 'Verification pending' }),
    ).toBeInTheDocument();
    expect(within(main).getByText('Horizon did not accept the broadcast')).toBeInTheDocument();
    expect(within(main).getByText(/tx_bad_seq/)).toBeInTheDocument();
    expect(
      within(main).queryByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).not.toBeInTheDocument();
    const submittedCall = api.calls.find((call) => call.path.endsWith('/submitted'));
    expect(submittedCall?.body).toEqual({
      txHash: TX_HASH,
      outcomeHint: 'ERROR',
      errorCode: 'tx_bad_seq',
    });
  });

  it('shows pending ledger verification and confirms success only after a later verify call', async () => {
    const { main, api, user } = await openForm({
      submitted: () => ({ status: 200, body: makeVerify('PENDING_VERIFICATION') }),
      verify: () => ({ status: 200, body: makeVerify('SUCCESSFUL') }),
    });
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    await within(main).findByRole('heading', { name: 'Review payment' });
    await user.click(within(main).getByRole('button', { name: 'Confirm and sign in Freighter' }));

    expect(
      await within(main).findByRole('heading', { name: 'Verification pending' }),
    ).toBeInTheDocument();
    await user.click(within(main).getByRole('button', { name: 'Check verification again' }));
    expect(
      await within(main).findByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/verify'))).toBe(true);
  });

  it('shows a validated ledger failure without a success link', async () => {
    const { main, user } = await openForm({
      submitted: () => ({ status: 200, body: makeVerify('FAILED') }),
    });
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));
    await within(main).findByRole('heading', { name: 'Review payment' });
    await user.click(within(main).getByRole('button', { name: 'Confirm and sign in Freighter' }));

    expect(
      await within(main).findByRole('heading', { name: 'Payment failed on Stellar Testnet' }),
    ).toBeInTheDocument();
    expect(
      within(main).getByText(
        'A validated ledger reports that this transaction failed. The spending reservation was released.',
      ),
    ).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Send another payment' })).toBeInTheDocument();
    expect(
      within(main).queryByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).not.toBeInTheDocument();
  });

  it('shows the disabled state when the server kill switch turns payments off', async () => {
    mockPaymentApi({
      options: () => ({
        status: 200,
        body: {
          network: 'testnet',
          networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
          paymentsEnabled: false,
          assets: [{ code: 'XLM', issuer: null, assetKey: 'XLM' }],
          usdcProblem: 'not_approved',
        },
      }),
    });
    const main = renderSendPage();

    expect(await within(main).findByText('Payments are temporarily disabled')).toBeInTheDocument();
    expect(
      within(main).queryByRole('heading', { name: 'Payment details' }),
    ).not.toBeInTheDocument();
  });

  it('expires the session when a payment API call returns 401', async () => {
    const { main, user } = await openForm({
      prepare: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    await fillValidForm(main, user);
    await user.click(within(main).getByRole('button', { name: 'Review payment' }));

    expect(
      await within(main).findByRole('heading', { name: 'Sign in to send payments' }),
    ).toBeInTheDocument();
    expect(useWalletStore.getState().authStatus).toBe('unauthenticated');
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(
      within(toastRegion).getByText('Session expired. Sign in again to continue.'),
    ).toBeInTheDocument();
  });

  it('expires the page session when the seven-day expiry time has passed', async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: true });
    await act(async () => {
      mockPaymentApi({
        refresh: () => ({
          status: 200,
          body: makeSession(TEST_ADDRESS, {
            sessionExpiresAt: new Date(Date.now() - 1000).toISOString(),
          }),
        }),
      });
    });
    const main = renderSendPage();

    await waitFor(() =>
      expect(
        within(main).getByRole('heading', { name: 'Sign in to send payments' }),
      ).toBeInTheDocument(),
    );
    expect(
      within(main).queryByRole('heading', { name: 'Payment details' }),
    ).not.toBeInTheDocument();
  });
});
