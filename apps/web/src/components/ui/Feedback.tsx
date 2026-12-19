import type { ReactNode } from 'react';
import { en } from '../../locales/en';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { Button } from './Button';

export type BadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant | undefined;
  className?: string | undefined;
}

export function Badge({ children, variant = 'neutral', className = '' }: BadgeProps) {
  return <span className={`badge badge--${variant} ${className}`.trim()}>{children}</span>;
}

export type Status = 'success' | 'pending' | 'failed' | 'warning' | 'neutral';

const statusConfig: Record<Status, { variant: BadgeVariant; icon: IconName }> = {
  success: { variant: 'success', icon: 'check' },
  pending: { variant: 'info', icon: 'clock' },
  failed: { variant: 'danger', icon: 'close' },
  warning: { variant: 'warning', icon: 'alert' },
  neutral: { variant: 'neutral', icon: 'info' },
};

interface StatusBadgeProps {
  status: Status;
  children: ReactNode;
  className?: string | undefined;
}

export function StatusBadge({ status, children, className = '' }: StatusBadgeProps) {
  const config = statusConfig[status];
  return (
    <Badge variant={config.variant} className={className}>
      <Icon name={config.icon} size={14} />
      <span>{children}</span>
    </Badge>
  );
}

export type AlertVariant = 'info' | 'warning' | 'danger' | 'success';

const alertIcons: Record<AlertVariant, IconName> = {
  info: 'info',
  warning: 'alert',
  danger: 'alert',
  success: 'check',
};

interface AlertProps {
  variant?: AlertVariant | undefined;
  title?: string | undefined;
  children?: ReactNode | undefined;
  action?: ReactNode | undefined;
  className?: string | undefined;
  role?: 'alert' | 'status' | 'note' | undefined;
}

export function Alert({
  variant = 'info',
  title,
  children,
  action,
  className = '',
  role,
}: AlertProps) {
  const resolvedRole = role ?? (variant === 'danger' ? 'alert' : undefined);
  return (
    <div className={`alert alert--${variant} ${className}`.trim()} role={resolvedRole}>
      <span className="alert__icon">
        <Icon name={alertIcons[variant]} size={20} />
      </span>
      <div className="alert__body">
        {title ? <p className="alert__title">{title}</p> : null}
        {children ? <div className="alert__text">{children}</div> : null}
      </div>
      {action ? <div className="alert__action">{action}</div> : null}
    </div>
  );
}

interface SkeletonProps {
  variant?: 'text' | 'card' | 'row' | undefined;
  lines?: number | undefined;
  className?: string | undefined;
}

export function Skeleton({ variant = 'text', lines = 3, className = '' }: SkeletonProps) {
  if (variant === 'card') {
    return (
      <div className={`skeleton skeleton--card ${className}`.trim()} aria-hidden="true">
        <span className="skeleton__line skeleton__line--short" />
        <span className="skeleton__line skeleton__line--large" />
        <span className="skeleton__line" />
      </div>
    );
  }

  return (
    <div className={`skeleton skeleton--${variant} ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span
          key={index}
          className={`skeleton__line ${index === lines - 1 ? 'skeleton__line--short' : ''}`}
        />
      ))}
    </div>
  );
}

interface EmptyStateProps {
  icon?: IconName | undefined;
  title: string;
  description: string;
  action?: ReactNode | undefined;
}

export function EmptyState({ icon = 'info', title, description, action }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon">
        <Icon name={icon} size={24} />
      </span>
      <h2 className="empty-state__title">{title}</h2>
      <p className="empty-state__description">{description}</p>
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

interface ErrorStateProps {
  title: string;
  message: string;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  supportText?: string | undefined;
}

export function ErrorState({
  title,
  message,
  onRetry,
  retryLabel = en.common.tryAgain,
  supportText,
}: ErrorStateProps) {
  return (
    <div className="error-state" role="alert">
      <span className="error-state__icon">
        <Icon name="alert" size={22} />
      </span>
      <div className="error-state__content">
        <h3 className="error-state__title">{title}</h3>
        <p className="error-state__message">{message}</p>
        {supportText ? <p className="error-state__support">{supportText}</p> : null}
      </div>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
