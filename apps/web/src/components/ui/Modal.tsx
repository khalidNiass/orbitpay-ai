import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { en } from '../../locales/en';
import { useFocusTrap } from '../../lib/focusTrap';
import { Icon } from './Icon';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode | undefined;
  description?: string | undefined;
  closeLabel?: string | undefined;
  size?: 'sm' | 'md' | undefined;
}

type ModalPanelProps = Omit<ModalProps, 'open'>;

function ModalPanel({
  onClose,
  title,
  children,
  footer,
  description,
  closeLabel = en.common.closeDialog,
  size = 'md',
}: ModalPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useFocusTrap(true, onClose, panelRef);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`modal modal--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="modal__header">
          <h2 className="modal__title" id={titleId}>
            {title}
          </h2>
          <button
            type="button"
            className="btn btn--ghost btn--icon modal__close"
            onClick={onClose}
            aria-label={closeLabel}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="modal__body">
          {description ? (
            <p className="modal__description" id={descriptionId}>
              {description}
            </p>
          ) : null}
          {children}
        </div>
        {footer ? <div className="modal__footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Modal({ open, ...props }: ModalProps) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(<ModalPanel {...props} />, document.body);
}
