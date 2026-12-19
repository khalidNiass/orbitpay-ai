import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrismaAiConversationRepository } from '../dist/modules/ai/conversation-repository.js';
import {
  boundEphemeralHistory,
  createInMemoryAiConversationRepository,
} from '../dist/modules/ai/memory-repository.js';
import { DEFAULT_USER_PREFERENCES } from '../dist/modules/users/preferences-types.js';
import { createInMemoryUserPreferencesRepository } from '../dist/modules/users/memory-repository.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function textResult(text) {
  return { type: 'TEXT', text };
}

function pairInput(overrides = {}) {
  const userTime = new Date('2026-12-19T10:00:00.000Z');
  const assistantTime = new Date('2026-12-19T10:00:01.000Z');
  return {
    userId: USER_A,
    conversationId: null,
    title: 'First conversation',
    userMessage: { role: 'USER', content: 'Hello', createdAt: userTime },
    assistantMessage: {
      role: 'ASSISTANT',
      content: 'Hello back',
      structured: textResult('Hello back'),
      createdAt: assistantTime,
    },
    updatedAt: assistantTime,
    ...overrides,
  };
}

test('persists a new conversation and message pair atomically in memory', async () => {
  const repository = createInMemoryAiConversationRepository();
  const input = pairInput();
  const saved = await repository.persistMessagePair(input);
  assert.ok(saved);
  assert.equal(saved.conversation.userId, USER_A);
  assert.equal(saved.conversation.title, 'First conversation');
  assert.equal(saved.conversation.createdAt.getTime(), input.userMessage.createdAt.getTime());
  assert.equal(saved.conversation.updatedAt.getTime(), input.updatedAt.getTime());
  assert.equal(saved.userMessage.role, 'USER');
  assert.equal(saved.userMessage.structured, null);
  assert.equal(saved.userMessage.toolCalls, null);
  assert.equal(saved.userMessage.tokenCount, null);
  assert.equal(saved.assistantMessage.role, 'ASSISTANT');
  assert.deepEqual(saved.assistantMessage.structured, textResult('Hello back'));
  assert.equal(saved.assistantMessage.toolCalls, null);
  assert.equal(saved.assistantMessage.tokenCount, null);
  assert.equal(repository.conversations().length, 1);
  assert.equal(repository.messages().length, 2);
});

test('appends message pairs in order and updates conversation updatedAt', async () => {
  const repository = createInMemoryAiConversationRepository();
  const first = await repository.persistMessagePair(pairInput());
  assert.ok(first);
  const conversationId = first.conversation.id;

  const userTime = new Date('2026-12-19T10:00:05.000Z');
  const assistantTime = new Date('2026-12-19T10:00:06.000Z');
  const second = await repository.persistMessagePair({
    userId: USER_A,
    conversationId,
    userMessage: { role: 'USER', content: 'Second question', createdAt: userTime },
    assistantMessage: {
      role: 'ASSISTANT',
      content: 'Second answer',
      structured: textResult('Second answer'),
      createdAt: assistantTime,
    },
    updatedAt: assistantTime,
  });
  assert.ok(second);
  assert.equal(second.conversation.updatedAt.getTime(), assistantTime.getTime());

  const messages = await repository.listMessages(USER_A, conversationId);
  assert.equal(messages.total, 4);
  assert.equal(messages.items.length, 4);
  assert.deepEqual(
    messages.items.map((message) => message.content),
    ['Hello', 'Hello back', 'Second question', 'Second answer'],
  );
  for (let index = 1; index < messages.items.length; index += 1) {
    const previous = messages.items[index - 1];
    const current = messages.items[index];
    const timeOrder = current.createdAt.getTime() - previous.createdAt.getTime();
    assert.ok(
      timeOrder > 0 || (timeOrder === 0 && current.id >= previous.id),
      'messages must be ordered by createdAt ASC, id ASC',
    );
  }
});

test('message pagination defaults to page 1 and limit 50, orders stably and validates input', async () => {
  const repository = createInMemoryAiConversationRepository();
  let timestamp = Date.parse('2026-12-19T10:00:00.000Z');
  const first = await repository.persistMessagePair(
    pairInput({
      userMessage: { role: 'USER', content: 'Question 0', createdAt: new Date(timestamp) },
      assistantMessage: {
        role: 'ASSISTANT',
        content: 'Answer 0',
        structured: textResult('Answer 0'),
        createdAt: new Date(timestamp + 1000),
      },
      updatedAt: new Date(timestamp + 1000),
    }),
  );
  assert.ok(first);
  const conversationId = first.conversation.id;
  for (let index = 1; index < 28; index += 1) {
    timestamp += 2000;
    const saved = await repository.persistMessagePair({
      userId: USER_A,
      conversationId,
      userMessage: {
        role: 'USER',
        content: `Question ${index}`,
        createdAt: new Date(timestamp),
      },
      assistantMessage: {
        role: 'ASSISTANT',
        content: `Answer ${index}`,
        structured: textResult(`Answer ${index}`),
        createdAt: new Date(timestamp + 1000),
      },
      updatedAt: new Date(timestamp + 1000),
    });
    assert.ok(saved);
  }

  const defaults = await repository.listMessages(USER_A, conversationId);
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, 50);
  assert.equal(defaults.total, 56);
  assert.equal(defaults.totalPages, 2);
  assert.equal(defaults.hasMore, true);
  assert.equal(defaults.items.length, 50);

  const secondPage = await repository.listMessages(USER_A, conversationId, {
    page: 2,
    limit: 50,
  });
  assert.equal(secondPage.items.length, 6);
  assert.equal(secondPage.hasMore, false);

  const all = await repository.listMessages(USER_A, conversationId, {
    page: 1,
    limit: 100,
  });
  assert.equal(all.items.length, 56);
  assert.deepEqual(
    [...defaults.items, ...secondPage.items].map((message) => message.id),
    all.items.map((message) => message.id),
  );
  for (let index = 1; index < all.items.length; index += 1) {
    const previous = all.items[index - 1];
    const current = all.items[index];
    const timeOrder = current.createdAt.getTime() - previous.createdAt.getTime();
    assert.ok(
      timeOrder > 0 || (timeOrder === 0 && current.id >= previous.id),
      'message pages must be ordered by createdAt ASC, id ASC',
    );
  }

  const partial = await repository.listMessages(USER_A, conversationId, { page: 2 });
  assert.equal(partial.page, 2);
  assert.equal(partial.limit, 50);
  assert.equal(partial.items.length, 6);

  for (const query of [
    { page: 0, limit: 50 },
    { page: 1, limit: 0 },
    { page: 1, limit: 101 },
    { page: 1.5, limit: 50 },
    { page: 1, limit: 10.5 },
    { page: Number.NaN, limit: 50 },
  ]) {
    await assert.rejects(
      () => repository.listMessages(USER_A, conversationId, query),
      (error) => error.code === 'VALIDATION_ERROR',
    );
  }
});

test('Prisma message pagination uses skip, take, count and ownership filters', async () => {
  const calls = { findMany: [], count: [] };
  const client = {
    aiMessage: {
      async findMany(args) {
        calls.findMany.push(args);
        return [
          {
            id: 'message-1',
            conversationId: 'conversation-1',
            role: 'ASSISTANT',
            content: 'Hello',
            structured: { type: 'TEXT', text: 'Hello' },
            createdAt: new Date('2026-12-19T10:00:00.000Z'),
            tokenCount: null,
          },
        ];
      },
      async count(args) {
        calls.count.push(args);
        return 123;
      },
    },
  };
  const repository = createPrismaAiConversationRepository(client);

  const defaults = await repository.listMessages(USER_A, 'conversation-1');
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, 50);
  assert.equal(defaults.total, 123);
  assert.equal(defaults.totalPages, 3);
  assert.equal(defaults.hasMore, true);
  assert.equal(defaults.items.length, 1);
  assert.deepEqual(defaults.items[0].structured, textResult('Hello'));
  assert.equal(calls.findMany[0].skip, 0);
  assert.equal(calls.findMany[0].take, 50);
  assert.deepEqual(calls.findMany[0].orderBy, [{ createdAt: 'asc' }, { id: 'asc' }]);
  assert.deepEqual(calls.findMany[0].where, {
    conversationId: 'conversation-1',
    role: { in: ['USER', 'ASSISTANT'] },
    conversation: { userId: USER_A },
  });
  assert.deepEqual(calls.count[0].where, calls.findMany[0].where);

  await repository.listMessages(USER_A, 'conversation-1', { page: 3, limit: 100 });
  assert.equal(calls.findMany[1].skip, 200);
  assert.equal(calls.findMany[1].take, 100);

  const callsBeforeInvalid = calls.findMany.length;
  for (const query of [
    { page: 0, limit: 50 },
    { page: 1, limit: 0 },
    { page: 1, limit: 101 },
    { page: 1.5, limit: 50 },
  ]) {
    await assert.rejects(
      () => repository.listMessages(USER_A, 'conversation-1', query),
      (error) => error.code === 'VALIDATION_ERROR',
    );
  }
  assert.equal(calls.findMany.length, callsBeforeInvalid);
});

test('rejects an assistant timestamp before the user timestamp without partial writes', async () => {
  const repository = createInMemoryAiConversationRepository();
  const userTime = new Date('2026-12-19T10:00:10.000Z');
  const earlier = new Date('2026-12-19T10:00:09.000Z');
  await assert.rejects(
    () =>
      repository.persistMessagePair(
        pairInput({
          userMessage: { role: 'USER', content: 'Hello', createdAt: userTime },
          assistantMessage: {
            role: 'ASSISTANT',
            content: 'Too early',
            structured: textResult('Too early'),
            createdAt: earlier,
          },
          updatedAt: userTime,
        }),
      ),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(repository.conversations().length, 0);
  assert.equal(repository.messages().length, 0);
});

test('invalid structured data is rejected before writes and valid data is preserved', async () => {
  const repository = createInMemoryAiConversationRepository();
  const invalidStructured = { type: 'TEXT', text: 'ok', extra: true };
  await assert.rejects(
    () =>
      repository.persistMessagePair(
        pairInput({
          assistantMessage: {
            role: 'ASSISTANT',
            content: 'Invalid result',
            structured: invalidStructured,
            createdAt: new Date('2026-12-19T10:00:01.000Z'),
          },
        }),
      ),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(repository.conversations().length, 0);
  assert.equal(repository.messages().length, 0);

  const valid = await repository.persistMessagePair(pairInput());
  assert.ok(valid);
  assert.equal(valid.userMessage.structured, null);
  assert.deepEqual(valid.assistantMessage.structured, textResult('Hello back'));
  const updatedBefore = (await repository.findConversation(USER_A, valid.conversation.id))
    .updatedAt;

  await assert.rejects(
    () =>
      repository.persistMessagePair({
        userId: USER_A,
        conversationId: valid.conversation.id,
        userMessage: {
          role: 'USER',
          content: 'Next question',
          createdAt: new Date('2026-12-19T10:04:00.000Z'),
        },
        assistantMessage: {
          role: 'ASSISTANT',
          content: 'Bad refusal',
          structured: {
            type: 'REFUSAL',
            status: 'REFUSED',
            reasonCode: 'NOT_A_REAL_REASON',
            safetyNotice: null,
          },
          createdAt: new Date('2026-12-19T10:04:01.000Z'),
        },
        updatedAt: new Date('2026-12-19T10:04:01.000Z'),
      }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(repository.messages().length, 2);
  assert.equal(
    (await repository.findConversation(USER_A, valid.conversation.id)).updatedAt.getTime(),
    updatedBefore.getTime(),
  );
});

test('Prisma persistence validates structured data before a transaction and stores canonical data', async () => {
  let transactionCount = 0;
  const rejectedRepository = createPrismaAiConversationRepository({
    async $transaction() {
      transactionCount += 1;
      throw new Error('transaction must not open');
    },
  });
  await assert.rejects(
    () =>
      rejectedRepository.persistMessagePair(
        pairInput({
          assistantMessage: {
            role: 'ASSISTANT',
            content: 'Invalid result',
            structured: { type: 'TEXT', text: '' },
            createdAt: new Date('2026-12-19T10:00:01.000Z'),
          },
        }),
      ),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(transactionCount, 0);

  const captured = { conversation: null, messages: [] };
  const acceptedRepository = createPrismaAiConversationRepository({
    async $transaction(callback) {
      return callback({
        aiConversation: {
          async create({ data }) {
            captured.conversation = data;
            return data;
          },
        },
        aiMessage: {
          async create({ data }) {
            captured.messages.push(data);
            return {
              id: data.id,
              conversationId: data.conversationId,
              role: data.role,
              content: data.content,
              structured: data.structured,
              createdAt: data.createdAt,
              tokenCount: data.tokenCount,
            };
          },
        },
      });
    },
  });
  const saved = await acceptedRepository.persistMessagePair(pairInput());
  assert.ok(saved);
  assert.ok(captured.conversation);
  assert.equal(captured.messages.length, 2);
  assert.deepEqual(captured.messages[1].structured, textResult('Hello back'));
  assert.ok(captured.messages[0].structured !== captured.messages[1].structured);
  assert.deepEqual(saved.assistantMessage.structured, textResult('Hello back'));
});

test('enforces owner scoping for retrieval, pagination, appending, deletion and clear-all', async () => {
  const repository = createInMemoryAiConversationRepository();
  const savedA = await repository.persistMessagePair(pairInput());
  const savedB = await repository.persistMessagePair(
    pairInput({ userId: USER_B, title: 'Other user conversation' }),
  );
  assert.ok(savedA && savedB);

  assert.equal(await repository.findConversation(USER_B, savedA.conversation.id), null);
  const foreignMessages = await repository.listMessages(USER_B, savedA.conversation.id);
  assert.equal(foreignMessages.total, 0);
  assert.deepEqual(foreignMessages.items, []);

  // A foreign user cannot append messages to another user's conversation.
  const foreignAppend = await repository.persistMessagePair({
    userId: USER_B,
    conversationId: savedA.conversation.id,
    userMessage: {
      role: 'USER',
      content: 'Injected',
      createdAt: new Date('2026-12-19T10:00:02.000Z'),
    },
    assistantMessage: {
      role: 'ASSISTANT',
      content: 'Injected reply',
      structured: textResult('Injected reply'),
      createdAt: new Date('2026-12-19T10:00:03.000Z'),
    },
    updatedAt: new Date('2026-12-19T10:00:03.000Z'),
  });
  assert.equal(foreignAppend, null);
  assert.equal(repository.messages().length, 4);

  // Deleting a foreign conversation is a no-op; deleting an owned one cascades messages.
  assert.equal(await repository.deleteConversation(USER_B, savedA.conversation.id), false);
  assert.ok(await repository.findConversation(USER_A, savedA.conversation.id));
  assert.equal(await repository.deleteConversation(USER_A, savedA.conversation.id), true);
  assert.equal(await repository.findConversation(USER_A, savedA.conversation.id), null);
  const deletedMessages = await repository.listMessages(USER_A, savedA.conversation.id);
  assert.equal(deletedMessages.total, 0);
  assert.deepEqual(deletedMessages.items, []);
  assert.ok(await repository.findConversation(USER_B, savedB.conversation.id));

  // Clear-all only removes the caller's conversations and messages.
  const clearedA = await repository.clearConversations(USER_A);
  const clearedB = await repository.clearConversations(USER_B);
  assert.equal(clearedA, 0);
  assert.equal(clearedB, 1);
  assert.equal(repository.conversations().length, 0);
  assert.equal(repository.messages().length, 0);
});

test('paginates owned conversations by updatedAt descending and rejects invalid pages', async () => {
  const repository = createInMemoryAiConversationRepository();
  for (let index = 0; index < 3; index += 1) {
    await repository.createConversation({
      userId: USER_A,
      title: `Conversation ${index}`,
      now: new Date(`2026-12-19T10:00:0${index}.000Z`),
    });
  }
  const pageOne = await repository.listConversations(USER_A, { page: 1, limit: 2 });
  assert.equal(pageOne.items.length, 2);
  assert.equal(pageOne.total, 3);
  assert.equal(pageOne.totalPages, 2);
  assert.equal(pageOne.hasMore, true);
  assert.equal(pageOne.items[0].title, 'Conversation 2');
  assert.equal(pageOne.items[1].title, 'Conversation 1');

  const pageTwo = await repository.listConversations(USER_A, { page: 2, limit: 2 });
  assert.equal(pageTwo.items.length, 1);
  assert.equal(pageTwo.hasMore, false);
  assert.equal(pageTwo.items[0].title, 'Conversation 0');

  await assert.rejects(
    () => repository.listConversations(USER_A, { page: 0, limit: 20 }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
});

test('ephemeral history enforces the hard 20-message cap with a larger requested limit', () => {
  const history = Array.from({ length: 25 }, (_, index) => ({
    role: index % 2 === 0 ? 'USER' : 'ASSISTANT',
    content: `Message ${index}`,
  }));
  const defaults = boundEphemeralHistory(history);
  assert.equal(defaults.length, 20);
  assert.equal(defaults[0].content, 'Message 5');
  assert.equal(defaults[19].content, 'Message 24');

  const broad = boundEphemeralHistory(history, 100);
  assert.equal(broad.length, 20);
  assert.equal(broad[0].content, 'Message 5');
  assert.equal(broad[19].content, 'Message 24');

  assert.equal(history.length, 25);
  for (let index = 0; index < history.length; index += 1) {
    assert.equal(history[index].content, `Message ${index}`);
  }
  assert.deepEqual(boundEphemeralHistory(undefined, 20), []);
  assert.deepEqual(boundEphemeralHistory(history, 0), []);
});

test('ephemeral history enforces 2,000 characters and drops malformed entries', () => {
  const maxContent = 'a'.repeat(2000);
  const tooLong = { role: 'USER', content: 'b'.repeat(2001) };
  const validFirst = { role: 'USER', content: maxContent };
  const malformed = [
    null,
    'not-an-object',
    { role: 'TOOL', content: 'tool content' },
    { role: 'SYSTEM', content: 'system content' },
    { role: 'USER', content: '' },
    { role: 'USER', content: 123 },
    { role: 'USER' },
    { role: 'USER', content: 'extra field', extra: true },
  ];
  const latest = { role: 'ASSISTANT', content: 'Latest valid reply' };
  const input = [tooLong, validFirst, ...malformed, latest];
  const snapshot = input.map((entry) =>
    entry !== null && typeof entry === 'object' ? { ...entry } : entry,
  );

  const bounded = boundEphemeralHistory(input, 100);
  assert.deepEqual(bounded, [validFirst, latest]);
  assert.equal(bounded[0].content.length, 2000);
  assert.deepEqual(input, snapshot);

  assert.deepEqual(boundEphemeralHistory([tooLong, ...malformed]), []);
});

test('preferences read returns defaults without inserting a row', async () => {
  const repository = createInMemoryUserPreferencesRepository();
  const defaults = await repository.findByUserId(USER_A);
  assert.equal(defaults.userId, USER_A);
  assert.equal(defaults.theme, DEFAULT_USER_PREFERENCES.theme);
  assert.equal(defaults.language, 'en');
  assert.equal(defaults.fiatCurrency, null);
  assert.equal(defaults.saveConversations, true);
  assert.equal(defaults.analyticsOptIn, false);
  assert.equal(defaults.notifications, null);
  assert.equal(defaults.updatedAt, null);
  assert.equal(repository.records().length, 0);
});

test('preferences upsert is owner-scoped and preserves approved defaults', async () => {
  const repository = createInMemoryUserPreferencesRepository();
  const firstTime = new Date('2026-12-19T11:00:00.000Z');
  const created = await repository.upsert(USER_A, { saveConversations: false }, firstTime);
  assert.equal(created.userId, USER_A);
  assert.equal(created.saveConversations, false);
  assert.equal(created.theme, 'SYSTEM');
  assert.equal(created.language, 'en');
  assert.equal(created.fiatCurrency, null);
  assert.equal(created.analyticsOptIn, false);
  assert.equal(created.updatedAt.getTime(), firstTime.getTime());
  assert.equal(repository.records().length, 1);

  const secondTime = new Date('2026-12-19T11:05:00.000Z');
  const updated = await repository.upsert(
    USER_A,
    {
      theme: 'DARK',
      notifications: {
        paymentResults: true,
        limitWarnings: false,
        securityAlerts: true,
        productNews: false,
      },
    },
    secondTime,
  );
  assert.equal(updated.theme, 'DARK');
  assert.equal(updated.saveConversations, false);
  assert.deepEqual(updated.notifications, {
    paymentResults: true,
    limitWarnings: false,
    securityAlerts: true,
    productNews: false,
  });
  assert.equal(updated.updatedAt.getTime(), secondTime.getTime());

  const otherDefaults = await repository.findByUserId(USER_B);
  assert.equal(otherDefaults.theme, 'SYSTEM');
  assert.equal(otherDefaults.updatedAt, null);
  assert.equal(repository.records().length, 1);

  const cleared = await repository.upsert(USER_A, { notifications: null }, secondTime);
  assert.equal(cleared.notifications, null);
});

test('rejects TOOL and wrong message roles before any write', async () => {
  const userTime = new Date('2026-12-19T10:00:00.000Z');
  const assistantTime = new Date('2026-12-19T10:00:01.000Z');
  const inMemory = createInMemoryAiConversationRepository();

  for (const input of [
    pairInput({
      userMessage: { role: 'TOOL', content: 'Tool row', createdAt: userTime },
    }),
    pairInput({
      assistantMessage: {
        role: 'USER',
        content: 'Wrong assistant role',
        structured: textResult('Wrong assistant role'),
        createdAt: assistantTime,
      },
    }),
  ]) {
    await assert.rejects(
      () => inMemory.persistMessagePair(input),
      (error) => error.code === 'VALIDATION_ERROR',
    );
  }
  assert.equal(inMemory.conversations().length, 0);
  assert.equal(inMemory.messages().length, 0);

  let transactions = 0;
  const prisma = createPrismaAiConversationRepository({
    async $transaction() {
      transactions += 1;
      throw new Error('transaction must not open for invalid roles');
    },
  });
  await assert.rejects(
    () =>
      prisma.persistMessagePair(
        pairInput({
          userMessage: { role: 'TOOL', content: 'Tool row', createdAt: userTime },
        }),
      ),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () =>
      prisma.persistMessagePair(
        pairInput({
          assistantMessage: {
            role: 'TOOL',
            content: 'Tool result',
            structured: textResult('Tool result'),
            createdAt: assistantTime,
          },
        }),
      ),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(transactions, 0);
});

test('Prisma message listing drops unexpected stored roles instead of exposing them as USER', async () => {
  const client = {
    aiMessage: {
      async findMany() {
        return [
          {
            id: 'message-tool',
            conversationId: 'conversation-1',
            role: 'TOOL',
            content: 'raw-tool-role-marker',
            structured: null,
            createdAt: new Date('2026-12-19T10:00:00.000Z'),
            tokenCount: null,
          },
          {
            id: 'message-assistant',
            conversationId: 'conversation-1',
            role: 'ASSISTANT',
            content: 'Safe assistant reply',
            structured: textResult('Safe assistant reply'),
            createdAt: new Date('2026-12-19T10:00:01.000Z'),
            tokenCount: null,
          },
        ];
      },
      async count() {
        return 1;
      },
    },
  };
  const repository = createPrismaAiConversationRepository(client);
  const result = await repository.listMessages(USER_A, 'conversation-1');
  assert.equal(result.total, 1);
  assert.deepEqual(
    result.items.map((message) => message.role),
    ['ASSISTANT'],
  );
  assert.equal(JSON.stringify(result).includes('raw-tool-role-marker'), false);
});
