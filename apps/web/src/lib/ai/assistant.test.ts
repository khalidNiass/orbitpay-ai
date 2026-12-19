import { describe, expect, it } from 'vitest';
import {
  buildEphemeralHistory,
  displayMessageFromLocal,
  isSessionFailure,
  latestMessagePage,
  prependOlderMessages,
} from './assistant';
import type { AssistantDisplayMessage } from './assistant';

function message(
  key: string,
  role: 'USER' | 'ASSISTANT',
  content: string,
  secretBlocked = false,
): AssistantDisplayMessage {
  return displayMessageFromLocal(
    key,
    role,
    content,
    null,
    '2026-12-19T10:00:00.000Z',
    secretBlocked,
  );
}

describe('Assistant helpers', () => {
  it('keeps only the newest 20 non-secret messages within the length limit', () => {
    const messages: AssistantDisplayMessage[] = [];
    for (let index = 0; index < 25; index += 1) {
      messages.push(
        message(`m${index}`, index % 2 === 0 ? 'USER' : 'ASSISTANT', `Message ${index}`),
      );
    }
    messages.push(message('secret', 'USER', 'my secret key', true));
    messages.push(message('long', 'ASSISTANT', 'x'.repeat(2001)));

    const history = buildEphemeralHistory(messages);

    expect(history).toHaveLength(20);
    expect(history[0]).toEqual({ role: 'ASSISTANT', content: 'Message 5' });
    expect(history[19]).toEqual({ role: 'USER', content: 'Message 24' });
    expect(history.some((item) => item.content.includes('secret'))).toBe(false);
    expect(history.some((item) => item.content.length > 2000)).toBe(false);
  });

  it('excludes secret user messages and secret refusals', () => {
    const history = buildEphemeralHistory([
      message('u1', 'USER', 'hello'),
      message('a1', 'ASSISTANT', 'secret info', true),
      message('u2', 'USER', 'secret input', true),
      message('a2', 'ASSISTANT', 'normal reply', true),
    ]);
    expect(history).toEqual([{ role: 'USER', content: 'hello' }]);
  });

  it('prepends older messages without duplicates and preserves order', () => {
    const current = [message('m2', 'USER', 'two'), message('m3', 'ASSISTANT', 'three')];
    const older = [message('m1', 'USER', 'one'), message('m2', 'USER', 'two')];
    expect(prependOlderMessages(current, older).map((item) => item.key)).toEqual([
      'm1',
      'm2',
      'm3',
    ]);
  });

  it('calculates the latest page and detects session failures', () => {
    expect(latestMessagePage(0, 100)).toBe(1);
    expect(latestMessagePage(1, 100)).toBe(1);
    expect(latestMessagePage(101, 100)).toBe(2);
    expect(isSessionFailure(401, 'UNAUTHENTICATED')).toBe(true);
    expect(isSessionFailure(503, 'DATABASE_UNAVAILABLE')).toBe(false);
  });
});
