import type { ReactNode } from 'react';

interface CardProps {
  children: ReactNode;
  className?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  action?: ReactNode | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
}

export function Card({
  children,
  className = '',
  title,
  description,
  action,
  headingLevel = 3,
}: CardProps) {
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  return (
    <section className={`card ${className}`.trim()}>
      {title || action ? (
        <div className="card__header">
          <div>
            {title ? <Heading className="card__title">{title}</Heading> : null}
            {description ? <p className="card__description">{description}</p> : null}
          </div>
          {action ? <div className="card__action">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

interface StatCardProps {
  label: string;
  value: string;
  secondary?: string | undefined;
  action?: ReactNode | undefined;
  primary?: boolean | undefined;
}

export function StatCard({ label, value, secondary, action, primary = false }: StatCardProps) {
  return (
    <section className={`card stat-card ${primary ? 'stat-card--primary' : ''}`.trim()}>
      <div className="stat-card__top">
        <p className="stat-card__label">{label}</p>
        {action}
      </div>
      <p className="stat-card__value tabular">{value}</p>
      {secondary ? <p className="stat-card__secondary">{secondary}</p> : null}
    </section>
  );
}
