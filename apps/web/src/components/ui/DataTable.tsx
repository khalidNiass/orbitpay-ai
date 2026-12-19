import type { ReactNode } from 'react';
import { en } from '../../locales/en';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  className?: string | undefined;
}

interface DataTableProps<T> {
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  getRowKey: (row: T, index: number) => string;
  caption: string;
  emptyMessage?: ReactNode | undefined;
}

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  caption,
  emptyMessage = en.common.noRowsToShow,
}: DataTableProps<T>) {
  return (
    <div className="table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={column.className}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="table__empty" colSpan={columns.length}>
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr key={getRowKey(row, index)}>
                {columns.map((column) => (
                  <td key={column.key} className={column.className}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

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
