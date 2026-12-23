import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon } from '@stellar/stellar-sdk';
import { getAddress, getNetwork, isAllowed, isConnected } from '@stellar/varial-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { TransactionEntry, TransactionListResponse } from '../lib/transactions/api';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';
import { MAINNET, SECOND_ADDRESS, TESTNET, TEST_ADDRESS, makeSession } from '../test/authMocks';

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);

const USDC_ISSUER = TEST_ADDRESS;
const HASH_IN = '1'.repeat(64);
const HASH_OUT = '2'.repeat(64);
const HASH_PENDING = '3'.repeat(64);
const HASH_UNVERIFIED = '4'.repeat(64);
const HASH_FAILED = '5'.repeat(64);

function makeEntry(overrides: Partial<TransactionEntry> = {}): TransactionEntry {
  const txHash = overrides.txHash ?? HASH_IN;
  return {
    id: `${txHash}:0`,
    network: 'testnet',
    txHash,
    ledger: 500,
    operationIndex: 0,
    direction: 'RECEIVED',
    source: 'EXTERNAL',
    isOrbitPayAi: false,
    orbitPayVerified: false,
    status: 'SUCCESSFUL',
    confirmation: 'LEDGER',
    sender: SECOND_ADDRESS,
    recipient: TEST_ADDRESS,
    counterparty: SECOND_ADDRESS,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '10.0000000',
    feeStroops: 100,
    feeXlm: '0.0000100',
    memo: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    ...overrides,
  };
}

function makeListResponse(
  items: readonly TransactionEntry[],
  overrides: Partial<TransactionListResponse> = {},
): TransactionListResponse {
  const total = overrides.total ?? items.length;
  return {
    items,
    total,
    page: overrides.page ?? 1,
    limit: overrides.limit ?? 20,
    totalPages: overrides.totalPages ?? Math.max(1, Math.ceil(total / 20)),
    hasMore: overrides.hasMore ?? total > 20,
    summary: overrides.summary ?? {
      total,
      sent: items.filter((item) => item.direction === 'SENT').length,
      received: items.filter((item) => item.direction === 'RECEIVED').length,
      successful: items.filter((item) => item.status === 'SUCCESSFUL').length,
      failed: items.filter((item) => item.status === 'FAILED').length,
      pending: items.filter((item) => item.status === 'PENDING').length,
      unverified: items.filter((item) => item.status === 'UNVERIFIED').length,
      confirmed: items.filter((item) => item.confirmation === 'LEDGER').length,
      orbitPay: items.filter((item) => item.source === 'ORBITPAY_AI').length,
      external: items.filter((item) => item.source === 'EXTERNAL').length,
    },
    supportedAssets: overrides.supportedAssets ?? [
      { code: 'XLM', issuer: null, assetKey: 'XLM' },
      { code: 'USDC', issuer: USDC_ISSUER, assetKey: `USDC:${USDC_ISSUER}` },
    ],
    excludedUnsupportedCount: overrides.excludedUnsupportedCount ?? 0,
    meta: overrides.meta ?? {
      horizonFetchedAt: '2026-12-18T12:00:00.000Z',
      windowLimit: 200,
      windowFilled: false,
    },
  };
}

interface ApiCall {
  readonly path: string;
  readonly method: string;
  readonly search: URLSearchParams;
  readonly authorization: string | null;
}

interface ApiReply {
  readonly status: number;
  readonly body?: unknown;
}

type Handler = (call: ApiCall) => ApiReply | Promise<ApiReply>;

interface TransactionsApiHandlers {
  readonly refresh?: Handler;
  readonly list?: Handler;
  readonly detail?: Handler;
}

function mockTransactionsApi(handlers: TransactionsApiHandlers = {}) {
  const calls: ApiCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    const headers = new Headers(init?.headers);
    const call: ApiCall = {
      path: parsed.pathname,
      method: init?.method ?? 'GET',
      search: parsed.searchParams,
      authorization: headers.get('Authorization'),
    };
    calls.push(call);

    const respond = (reply: ApiReply): Response =>
      new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: reply.body === undefined ? {} : { 'Content-Type': 'application/json' },
      });

    if (call.path === '/api/v1/auth/refresh') {
      return respond(
        await (handlers.refresh ?? (() => ({ status: 200, body: makeSession() })))(call),
      );
    }
    if (call.path === '/api/v1/auth/logout') {
      return respond({ status: 204 });
    }
    if (call.path === '/api/v1/transactions') {
      return respond(
        await (handlers.list ?? (() => ({ status: 200, body: makeListResponse([]) })))(call),
      );
    }
    const detailMatch = /^\/api\/v1\/transactions\/(.+)$/u.exec(call.path);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1] ?? '');
      return respond(
        await (
          handlers.detail ??
          (() => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Missing.' } } }))
        )({ ...call, path: id }),
      );
    }
    return respond({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'No test route.' } },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

function renderTransactionsPage() {
  window.history.pushState({}, '', '/transactions');
  render(<App />);
  return screen.getByRole('main');
}

function listCalls(calls: readonly ApiCall[]): readonly ApiCall[] {
  return calls.filter((call) => call.path === '/api/v1/transactions');
}

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.getState().resetUi();
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: true });
  mockedGetAddress.mockResolvedValue({ address: TEST_ADDRESS });
  mockedGetNetwork.mockResolvedValue(TESTNET);
  vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue({
    subentry_count: 0,
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: [{ asset_type: 'native', balance: '100.0000000', selling_liabilities: '0.0000000' }],
  } as never);
});

describe('Transactions page', () => {
  it('shows incoming and outgoing transactions, opens details, copies addresses and links to the Testnet explorer', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const incoming = makeEntry({ txHash: HASH_IN });
    const outgoing = makeEntry({
      txHash: HASH_OUT,
      direction: 'SENT',
      source: 'ORBITPAY_AI',
      isOrbitPayAi: true,
      orbitPayVerified: true,
      sender: TEST_ADDRESS,
      recipient: SECOND_ADDRESS,
      counterparty: SECOND_ADDRESS,
      assetCode: 'USDC',
      assetIssuer: USDC_ISSUER,
      amount: '2.5000000',
      memo: 'Invoice 42',
      explorerUrl: null,
    });
    const api = mockTransactionsApi({
      list: () => ({ status: 200, body: makeListResponse([incoming, outgoing]) }),
      detail: (call) => {
        const entry = call.path === outgoing.id ? outgoing : incoming;
        return { status: 200, body: { transaction: entry } };
      },
    });
    const main = renderTransactionsPage();

    expect(
      await within(main).findByRole('button', {
        name: new RegExp(`View details for transaction ${HASH_IN}$`),
      }),
    ).toBeInTheDocument();
    expect(
      within(main).getByRole('button', {
        name: new RegExp(`View details for transaction ${HASH_OUT}$`),
      }),
    ).toBeInTheDocument();
    expect(within(main).getByText(/^Received from /)).toBeInTheDocument();
    expect(within(main).getByText(/^Sent to /)).toBeInTheDocument();
    expect(within(main).getByText('+10.0000000 XLM')).toBeInTheDocument();
    expect(within(main).getByText('-2.5000000 USDC')).toBeInTheDocument();
    expect(within(main).getByText('Showing 1–2 of 2')).toBeInTheDocument();

    const initialListCall = listCalls(api.calls)[0];
    expect(initialListCall?.authorization).toBe('Bearer access-token-1');
    expect(initialListCall?.search.get('wallet')).toBeNull();

    await user.click(
      within(main).getByRole('button', {
        name: new RegExp(`View details for transaction ${HASH_OUT}$`),
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    expect(
      await within(dialog).findByText(
        'This OrbitPay AI payment was independently verified on a validated Stellar Testnet ledger.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('OrbitPay AI')).toBeInTheDocument();
    expect(within(dialog).getByText('Invoice 42')).toBeInTheDocument();
    expect(within(dialog).getByText('USDC')).toBeInTheDocument();
    expect(within(dialog).getAllByText(USDC_ISSUER).length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText('0.0000100 XLM (100 stroops)')).toBeInTheDocument();
    expect(within(dialog).getByText(HASH_OUT)).toBeInTheDocument();
    expect(
      within(dialog).queryByRole('link', { name: /View on Stellar Explorer/ }),
    ).not.toBeInTheDocument();

    const copyAddressButtons = within(dialog).getAllByRole('button', { name: 'Copy address' });
    await user.click(copyAddressButtons[0] as HTMLElement);
    expect(writeText).toHaveBeenCalledWith(TEST_ADDRESS);

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Transaction details' })).not.toBeInTheDocument(),
    );

    await user.click(
      within(main).getByRole('button', {
        name: new RegExp(`View details for transaction ${HASH_IN}$`),
      }),
    );
    const incomingDialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    expect(
      await within(incomingDialog).findByText(
        'External wallet activity is observed from Stellar Testnet Horizon. OrbitPay AI did not prepare or verify it.',
      ),
    ).toBeInTheDocument();
    const explorer = within(incomingDialog).getByRole('link', {
      name: /View on Stellar Explorer/,
    });
    expect(explorer).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/tx/${HASH_IN}`,
    );
    expect(explorer).toHaveAttribute('target', '_blank');
    expect(explorer).toHaveAttribute('rel', 'noopener noreferrer');

    await user.click(within(incomingDialog).getByRole('button', { name: 'Copy transaction hash' }));
    expect(writeText).toHaveBeenCalledWith(HASH_IN);
  });

  it('shows an empty history state for a wallet with no transactions', async () => {
    const api = mockTransactionsApi({
      list: () => ({ status: 200, body: makeListResponse([]) }),
    });
    const main = renderTransactionsPage();

    expect(await within(main).findByText('No transactions yet')).toBeInTheDocument();
    expect(
      within(main).getByText(
        'This wallet has no incoming or outgoing payments on Stellar Testnet yet.',
      ),
    ).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: 'Send a payment' })).toHaveAttribute(
      'href',
      '/send',
    );
    expect(
      within(main).queryByRole('list', { name: 'Transaction history' }),
    ).not.toBeInTheDocument();
    expect(listCalls(api.calls)).toHaveLength(1);
  });

  it('applies search, direction, asset and date filters and shows a filtered empty state with clear', async () => {
    const entry = makeEntry({ txHash: HASH_IN, assetCode: 'USDC', assetIssuer: USDC_ISSUER });
    let calls = 0;
    const api = mockTransactionsApi({
      list: () => {
        calls += 1;
        return {
          status: 200,
          body: calls === 2 ? makeListResponse([]) : makeListResponse([entry]),
        };
      },
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();
    await within(main).findByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_IN}$`),
    });

    await user.type(within(main).getByLabelText('Search transactions'), HASH_IN);
    await user.click(within(main).getByRole('button', { name: 'Sent' }));
    await user.selectOptions(within(main).getByLabelText('Asset'), 'USDC');
    fireEvent.change(within(main).getByLabelText('From date'), {
      target: { value: '2026-12-01' },
    });
    fireEvent.change(within(main).getByLabelText('To date'), {
      target: { value: '2026-12-19' },
    });
    await user.click(within(main).getByRole('button', { name: 'Apply filters' }));

    expect(await within(main).findByText('No results for these filters')).toBeInTheDocument();
    const captured = listCalls(api.calls);
    expect(captured).toHaveLength(2);
    const query = captured[1]?.search;
    expect(query?.get('q')).toBe(HASH_IN);
    expect(query?.get('direction')).toBe('SENT');
    expect(query?.get('asset')).toBe('USDC');
    expect(query?.get('from')).toBe('2026-12-01');
    expect(query?.get('to')).toBe('2026-12-19');
    expect(query?.get('page')).toBe('1');
    expect(window.location.search).toContain('direction=SENT');
    expect(window.location.search).toContain('asset=USDC');

    await user.click(
      within(main).getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement,
    );
    expect(await within(main).findByText('Showing 1–1 of 1')).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('keeps the filter form in step with browser Back and Forward', async () => {
    const entry = makeEntry({ txHash: HASH_IN });
    const api = mockTransactionsApi({
      list: () => ({ status: 200, body: makeListResponse([entry]) }),
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();
    await within(main).findByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_IN}$`),
    });

    const search = within(main).getByLabelText('Search transactions');
    await user.type(search, HASH_IN);
    await user.click(within(main).getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(window.location.search).toContain(`q=${HASH_IN}`));
    expect(listCalls(api.calls).at(-1)?.search.get('q')).toBe(HASH_IN);

    await act(async () => {
      window.history.back();
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await waitFor(() => expect(window.location.search).toBe(''));
    expect(within(main).getByLabelText('Search transactions')).toHaveValue('');
    expect(listCalls(api.calls).at(-1)?.search.get('q')).toBeNull();

    await act(async () => {
      window.history.forward();
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await waitFor(() => expect(window.location.search).toContain(`q=${HASH_IN}`));
    expect(within(main).getByLabelText('Search transactions')).toHaveValue(HASH_IN);
  });

  it('paginates through results and requests the next page', async () => {
    const makeMany = (offset: number, count: number) =>
      Array.from({ length: count }, (_, index) => {
        const hash = `${(offset + index + 1).toString(16).padStart(64, '0')}`;
        return makeEntry({ txHash: hash, id: `${hash}:0` });
      });
    const firstPage = makeMany(0, 20);
    const secondPage = makeMany(20, 5);
    const fullSummary = {
      total: 25,
      sent: 0,
      received: 25,
      successful: 25,
      failed: 0,
      pending: 0,
      unverified: 0,
      confirmed: 25,
      orbitPay: 0,
      external: 25,
    };
    const api = mockTransactionsApi({
      list: (call) => {
        const requestedPage = call.search.get('page');
        if (requestedPage === '2') {
          return {
            status: 200,
            body: makeListResponse(secondPage, {
              total: 25,
              page: 2,
              totalPages: 2,
              hasMore: false,
              summary: fullSummary,
            }),
          };
        }
        return {
          status: 200,
          body: makeListResponse(firstPage, {
            total: 25,
            page: 1,
            totalPages: 2,
            hasMore: true,
            summary: fullSummary,
          }),
        };
      },
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();

    expect(await within(main).findByText('Showing 1–20 of 25')).toBeInTheDocument();
    expect(within(main).getByText('Page 1 of 2')).toBeInTheDocument();
    await user.click(within(main).getByRole('button', { name: 'Next' }));

    expect(await within(main).findByText('Showing 21–25 of 25')).toBeInTheDocument();
    expect(within(main).getByText('Page 2 of 2')).toBeInTheDocument();
    expect(listCalls(api.calls).map((call) => call.search.get('page'))).toEqual(['1', '2']);
    expect(window.location.search).toContain('page=2');
  });

  it('requires a valid authenticated session and does not request history without one', async () => {
    const api = mockTransactionsApi({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    const main = renderTransactionsPage();

    expect(
      await within(main).findByRole('heading', { name: 'Sign in to view transaction history' }),
    ).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: 'Open Wallet' })).toHaveAttribute(
      'href',
      '/wallet',
    );
    expect(listCalls(api.calls)).toHaveLength(0);
  });

  it('shows the connect gate when Freighter is not authorized', async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: false });
    mockedGetAddress.mockResolvedValue({ address: '' });
    const api = mockTransactionsApi();
    const main = renderTransactionsPage();

    expect(
      await within(main).findByRole('heading', { name: 'Connect your Stellar wallet' }),
    ).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Connect Freighter' })).toBeInTheDocument();
    expect(listCalls(api.calls)).toHaveLength(0);
  });

  it('blocks history when the wallet is not on Stellar Testnet', async () => {
    mockedGetNetwork.mockResolvedValue(MAINNET);
    const api = mockTransactionsApi();
    const main = renderTransactionsPage();

    expect(await within(main).findByText('Testnet required')).toBeInTheDocument();
    expect(within(main).getByText(/Freighter is set to Stellar Mainnet/)).toBeInTheDocument();
    expect(listCalls(api.calls)).toHaveLength(0);
  });

  it('expires the session and gates history when the API returns 401', async () => {
    mockTransactionsApi({
      list: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    const main = renderTransactionsPage();

    expect(
      await within(main).findByRole('heading', { name: 'Sign in to view transaction history' }),
    ).toBeInTheDocument();
    expect(useWalletStore.getState().authStatus).toBe('unauthenticated');
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(
      within(toastRegion).getByText('Session expired. Sign in again to view transactions.'),
    ).toBeInTheDocument();
  });

  it('shows a retryable error when Horizon or the API is unavailable and recovers on retry', async () => {
    let calls = 0;
    const api = mockTransactionsApi({
      list: () => {
        calls += 1;
        if (calls === 1) {
          return {
            status: 503,
            body: {
              error: { code: 'NETWORK_UNAVAILABLE', message: 'Horizon is unavailable.' },
            },
          };
        }
        return { status: 200, body: makeListResponse([makeEntry({ txHash: HASH_IN })]) };
      },
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();

    expect(
      await within(main).findByRole('heading', { name: 'Could not load transaction history' }),
    ).toBeInTheDocument();
    expect(
      within(main).getByText(
        'Stellar Testnet Horizon did not respond. Your session is still signed in. Try again.',
      ),
    ).toBeInTheDocument();
    await user.click(within(main).getByRole('button', { name: 'Try again' }));
    expect(
      await within(main).findByRole('button', {
        name: new RegExp(`View details for transaction ${HASH_IN}$`),
      }),
    ).toBeInTheDocument();
    expect(listCalls(api.calls)).toHaveLength(2);
  });

  it('never presents pending, unverified or failed transactions as successful', async () => {
    const pending = makeEntry({
      txHash: HASH_PENDING,
      id: `${HASH_PENDING}:0`,
      status: 'PENDING',
      confirmation: 'PENDING',
      ledger: null,
      source: 'ORBITPAY_AI',
      isOrbitPayAi: true,
      explorerUrl: null,
    });
    const unverified = makeEntry({
      txHash: HASH_UNVERIFIED,
      id: `${HASH_UNVERIFIED}:0`,
      status: 'UNVERIFIED',
      confirmation: 'UNVERIFIED',
      ledger: 501,
      source: 'ORBITPAY_AI',
      isOrbitPayAi: true,
    });
    const failed = makeEntry({
      txHash: HASH_FAILED,
      id: `${HASH_FAILED}:0`,
      status: 'FAILED',
      confirmation: 'LEDGER',
      ledger: 502,
      source: 'ORBITPAY_AI',
      isOrbitPayAi: true,
    });
    mockTransactionsApi({
      list: () => ({
        status: 200,
        body: makeListResponse([pending, unverified, failed]),
      }),
      detail: (call) => {
        const all = [pending, unverified, failed];
        const entry = all.find((item) => item.id === call.path);
        return entry
          ? { status: 200, body: { transaction: entry } }
          : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Missing.' } } };
      },
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();

    const pendingRow = await within(main).findByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_PENDING}$`),
    });
    const unverifiedRow = within(main).getByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_UNVERIFIED}$`),
    });
    const failedRow = within(main).getByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_FAILED}$`),
    });
    expect(within(pendingRow).getByText('Pending')).toBeInTheDocument();
    expect(within(pendingRow).queryByText('Successful')).not.toBeInTheDocument();
    expect(within(unverifiedRow).getByText('Unverified')).toBeInTheDocument();
    expect(within(unverifiedRow).queryByText('Successful')).not.toBeInTheDocument();
    expect(within(failedRow).getByText('Failed')).toBeInTheDocument();
    expect(within(failedRow).queryByText('Successful')).not.toBeInTheDocument();

    await user.click(unverifiedRow);
    const unverifiedDialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    expect(
      await within(unverifiedDialog).findByText(
        'This transaction could not be verified on a validated Stellar Testnet ledger. It is not reported as successful.',
      ),
    ).toBeInTheDocument();
    expect(within(unverifiedDialog).getByText('Unverified — not confirmed')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Transaction details' })).not.toBeInTheDocument(),
    );

    await user.click(pendingRow);
    const pendingDialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    expect(
      await within(pendingDialog).findByText(
        'This payment is signed or submitted but not yet confirmed on a validated ledger. It is not reported as successful.',
      ),
    ).toBeInTheDocument();
    expect(within(pendingDialog).getByText('Pending ledger confirmation')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Transaction details' })).not.toBeInTheDocument(),
    );

    await user.click(failedRow);
    const failedDialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    expect(
      await within(failedDialog).findByText(
        'Stellar Testnet recorded this transaction as failed. No funds moved.',
      ),
    ).toBeInTheDocument();
  });

  it('offers only configured supported assets for filtering', async () => {
    const entry = makeEntry({ txHash: HASH_IN });
    const api = mockTransactionsApi({
      list: () => ({
        status: 200,
        body: makeListResponse([entry], {
          supportedAssets: [{ code: 'XLM', issuer: null, assetKey: 'XLM' }],
          excludedUnsupportedCount: 2,
        }),
      }),
    });
    const main = renderTransactionsPage();
    const assetSelect = await within(main).findByLabelText('Asset');

    const options = within(assetSelect)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['All assets', 'XLM']);
    expect(within(main).queryByRole('option', { name: 'USDC' })).not.toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Apply filters' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.search.get('asset') !== null)).toBe(false);
  });

  it('shows a detail error with retry when Horizon detail lookup fails', async () => {
    let detailCalls = 0;
    const entry = makeEntry({ txHash: HASH_IN });
    mockTransactionsApi({
      list: () => ({ status: 200, body: makeListResponse([entry]) }),
      detail: () => {
        detailCalls += 1;
        if (detailCalls === 1) {
          return {
            status: 503,
            body: { error: { code: 'NETWORK_UNAVAILABLE', message: 'Unavailable.' } },
          };
        }
        return { status: 200, body: { transaction: entry } };
      },
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();
    const row = await within(main).findByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_IN}$`),
    });

    await user.click(row);
    const dialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    expect(
      await within(dialog).findByRole('heading', { name: 'Could not load transaction details' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(
      await within(dialog).findByText(
        'External wallet activity is observed from Stellar Testnet Horizon. OrbitPay AI did not prepare or verify it.',
      ),
    ).toBeInTheDocument();
    expect(detailCalls).toBe(2);
  });

  it('supports keyboard opening and closing of transaction details', async () => {
    const entry = makeEntry({ txHash: HASH_IN });
    mockTransactionsApi({
      list: () => ({ status: 200, body: makeListResponse([entry]) }),
      detail: () => ({ status: 200, body: { transaction: entry } }),
    });
    const user = userEvent.setup();
    const main = renderTransactionsPage();
    const row = await within(main).findByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_IN}$`),
    });

    expect(within(main).getByRole('form', { name: 'Transaction filters' })).toBeInTheDocument();
    expect(within(main).getByRole('list', { name: 'Transaction history' })).toBeInTheDocument();
    row.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Transaction details' });
    await within(dialog).findByText(
      'External wallet activity is observed from Stellar Testnet Horizon. OrbitPay AI did not prepare or verify it.',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
