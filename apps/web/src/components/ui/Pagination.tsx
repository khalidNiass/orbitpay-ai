import { en } from '../../locales/en';

interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  label?: string | undefined;
  previousLabel?: string | undefined;
  nextLabel?: string | undefined;
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  label = en.common.pagination,
  previousLabel = en.common.previous,
  nextLabel = en.common.next,
}: PaginationProps) {
  const safeTotal = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotal);
  return (
    <nav className="pagination" aria-label={label}>
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        onClick={() => onPageChange(safePage - 1)}
        disabled={safePage <= 1}
      >
        {previousLabel}
      </button>
      <span className="pagination__info tabular" aria-live="polite">
        {en.common.page} {safePage} {en.common.of} {safeTotal}
      </span>
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        onClick={() => onPageChange(safePage + 1)}
        disabled={safePage >= safeTotal}
      >
        {nextLabel}
      </button>
    </nav>
  );
}
