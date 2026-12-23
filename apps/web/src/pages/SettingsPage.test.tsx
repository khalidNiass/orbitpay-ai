import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Horizon } from '@stellar/stellar-sdk';
import { getAddress, getNetwork, isAllowed, isConnected } from '@stellar/varial-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { useWalletStore } from '../stores/walletStore';
import { TESTNET, TEST_ADDRESS, makeSession } from '../test/authMocks';

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);

interface ApiCall {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
}

interface ApiReply {
  readonly status: number;
  readonly body?: unknown;
}

function preferences(saveConversations: boolean) {
  return {
    theme: 'SYSTEM',
    language: 'en',
    fiatCurrency: null,
    saveConversations,
    analyticsOptIn: false,
    notifications: null,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockSettingsApi(
  options: {
    readonly initial?: boolean;
    readonly load?: (call: ApiCall) => ApiReply | Promise<ApiReply>;
    readonly patch?: (call: ApiCall) => ApiReply | Promise<ApiReply>;
  } = {},
) {
  const calls: ApiCall[] = [];
  let saved = options.initial ?? true;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? 'GET';
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = undefined;
      }
    }
    const call: ApiCall = { path, method, body };
    calls.push(call);

    if (path === '/api/v1/auth/refresh') {
      return jsonResponse(makeSession());
    }
    if (path === '/api/v1/auth/logout') {
      return new Response(null, { status: 204 });
    }
    if (path === '/api/v1/users/me/preferences') {
      if (method === 'PATCH') {
        if (options.patch) {
          const reply = await options.patch(call);
          return jsonResponse(reply.body, reply.status);
        }
        const updates = body as { saveConversations?: boolean };
        saved = updates.saveConversations ?? saved;
        return jsonResponse(preferences(saved));
      }
      if (options.load) {
        const reply = await options.load(call);
        return jsonResponse(reply.body, reply.status);
      }
      return jsonResponse(preferences(saved));
    }
    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'No test route.' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

function renderSettingsPage() {
  window.history.pushState({}, '', '/settings');
  render(<App />);
  return screen.getByRole('main');
}

beforeEach(() => {
  vi.clearAllMocks();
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

describe('Settings page conversation preference', () => {
  it('loads and updates Save AI conversations without changing other settings', async () => {
    const api = mockSettingsApi({ initial: true });
    const main = renderSettingsPage();

    const toggle = await within(main).findByRole('switch', { name: 'Save AI conversations' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(
      within(main).getByText('On. Your conversations are saved to your account.'),
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(
        api.calls.some(
          (call) => call.path === '/api/v1/users/me/preferences' && call.method === 'PATCH',
        ),
      ).toBe(true),
    );
    const patchCall = api.calls.find(
      (call) => call.path === '/api/v1/users/me/preferences' && call.method === 'PATCH',
    );
    expect(patchCall?.body).toEqual({ saveConversations: false });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(
      within(main).getByText('Off. Chats are not stored. Your existing conversations are kept.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('AI conversations will not be saved.')).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(await screen.findByText('AI conversations will be saved.')).toBeInTheDocument();

    const appearanceSwitch = screen.getByRole('switch', { name: 'Dark mode' });
    expect(appearanceSwitch).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'System' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('keeps the previous preference and shows an error when an update fails', async () => {
    mockSettingsApi({
      initial: true,
      patch: () => ({
        status: 503,
        body: {
          error: {
            code: 'DATABASE_UNAVAILABLE',
            message: 'User preferences are temporarily unavailable.',
          },
        },
      }),
    });
    const main = renderSettingsPage();

    const toggle = await within(main).findByRole('switch', { name: 'Save AI conversations' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);

    expect(
      await within(main).findByText(
        'Could not save your preference. The previous setting is unchanged.',
      ),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(
      within(main).getByText('On. Your conversations are saved to your account.'),
    ).toBeInTheDocument();

    fireEvent.click(within(main).getByRole('button', { name: 'Dismiss' }));
    expect(
      within(main).queryByText(
        'Could not save your preference. The previous setting is unchanged.',
      ),
    ).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('loads the saved preference and retries after a load failure', async () => {
    let attempts = 0;
    mockSettingsApi({
      initial: false,
      load: () => {
        attempts += 1;
        return attempts === 1
          ? {
              status: 503,
              body: {
                error: {
                  code: 'DATABASE_UNAVAILABLE',
                  message: 'User preferences are temporarily unavailable.',
                },
              },
            }
          : { status: 200, body: preferences(false) };
      },
    });
    const main = renderSettingsPage();

    expect(
      await within(main).findByText('Could not load your conversation preference. Try again.'),
    ).toBeInTheDocument();
    fireEvent.click(within(main).getByRole('button', { name: 'Try again' }));
    const toggle = await within(main).findByRole('switch', { name: 'Save AI conversations' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(attempts).toBe(2);
  });

  it('does not change preferences after a session expiry and shows the sign-in state', async () => {
    mockSettingsApi({
      initial: true,
      patch: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    const main = renderSettingsPage();
    const toggle = await within(main).findByRole('switch', { name: 'Save AI conversations' });
    fireEvent.click(toggle);

    expect(await within(main).findByText('Sign in to change this preference')).toBeInTheDocument();
    expect(useWalletStore.getState().authStatus).not.toBe('authenticated');
    expect(
      await screen.findByText('Session expired. Sign in again to change this preference.'),
    ).toBeInTheDocument();
  });
});
