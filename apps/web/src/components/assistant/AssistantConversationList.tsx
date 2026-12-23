import { en } from '../../locales/en';
import type { AiConversationMetadata } from '../../lib/ai/api';
import { Button, EmptyState, ErrorState, Icon, Skeleton } from '../ui';

function formatConversationDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

interface AssistantConversationListProps {
  readonly conversations: readonly AiConversationMetadata[];
  readonly listStatus: 'idle' | 'loading' | 'success' | 'error';
  readonly listError: string;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly selectedId: string | null;
  readonly savingEnabled: boolean;
  readonly busy: boolean;
  readonly onSelect: (conversation: AiConversationMetadata) => void;
  readonly onNew: () => void;
  readonly onDelete: (conversation: AiConversationMetadata) => void;
  readonly onClear: () => void;
  readonly onLoadMore: () => void;
  readonly onRetry: () => void;
}

export function AssistantConversationList({
  conversations,
  listStatus,
  listError,
  hasMore,
  loadingMore,
  selectedId,
  savingEnabled,
  busy,
  onSelect,
  onNew,
  onDelete,
  onClear,
  onLoadMore,
  onRetry,
}: AssistantConversationListProps) {
  const copy = en.pages.assistant.sidebar;

  if (!savingEnabled) {
    return (
      <div className="assistant-sidebar__disabled">
        <p className="assistant-sidebar__disabled-title">{copy.disabledTitle}</p>
        <p>{copy.disabledBody}</p>
      </div>
    );
  }

  const loadingInitial =
    (listStatus === 'loading' || listStatus === 'idle') && conversations.length === 0;

  return (
    <div className="assistant-sidebar__inner" tabIndex={0}>
      <Button
        variant="secondary"
        fullWidth
        disabled={busy}
        leftIcon={<Icon name="sparkles" size={16} />}
        onClick={onNew}
      >
        {copy.newChat}
      </Button>

      {loadingInitial ? (
        <div className="assistant-sidebar__loading" role="status" aria-live="polite">
          <Skeleton variant="row" lines={2} />
          <Skeleton variant="row" lines={2} />
          <Skeleton variant="row" lines={2} />
          <span className="sr-only">{copy.loading}</span>
        </div>
      ) : null}

      {listStatus === 'error' && conversations.length === 0 ? (
        <ErrorState
          title={copy.loadErrorTitle}
          message={listError}
          onRetry={onRetry}
          retryLabel={copy.retry}
        />
      ) : null}

      {listStatus !== 'error' && listStatus !== 'loading' && conversations.length === 0 ? (
        <div className="assistant-sidebar__empty">
          <EmptyState icon="list" title={copy.emptyTitle} description={copy.emptyBody} />
        </div>
      ) : null}

      {conversations.length > 0 ? (
        <ul className="assistant-conversation-list" aria-label={copy.label}>
          {conversations.map((conversation) => {
            const selected = conversation.id === selectedId;
            return (
              <li
                key={conversation.id}
                className={`assistant-conversation ${selected ? 'assistant-conversation--active' : ''}`}
              >
                <button
                  type="button"
                  className="assistant-conversation__select"
                  aria-current={selected ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => onSelect(conversation)}
                >
                  <span className="assistant-conversation__title">{conversation.title}</span>
                  <span className="assistant-conversation__time">
                    {formatConversationDate(conversation.updatedAt)}
                  </span>
                </button>
                <button
                  type="button"
                  className="assistant-conversation__delete"
                  aria-label={copy.deleteLabel.replace('{title}', conversation.title)}
                  disabled={busy}
                  onClick={() => onDelete(conversation)}
                >
                  <Icon name="close" size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {listStatus === 'error' && conversations.length > 0 ? (
        <div className="assistant-sidebar__inline-error" role="alert">
          <p>{listError}</p>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {copy.retry}
          </Button>
        </div>
      ) : null}

      {hasMore ? (
        <Button
          variant="ghost"
          size="sm"
          fullWidth
          isLoading={loadingMore}
          disabled={busy || loadingMore}
          onClick={onLoadMore}
        >
          {loadingMore ? copy.loadingMore : copy.loadMore}
        </Button>
      ) : null}

      {conversations.length > 0 ? (
        <Button variant="ghost" size="sm" fullWidth disabled={busy} onClick={onClear}>
          {copy.clearAll}
        </Button>
      ) : null}
    </div>
  );
}
