import { useEffect, useState } from 'react';
import { en } from '../../locales/en';
import { Icon } from './Icon';

interface CopyButtonProps {
  value: string;
  label?: string | undefined;
  copiedLabel?: string | undefined;
  errorLabel?: string | undefined;
  className?: string | undefined;
}

type CopyStatus = 'idle' | 'copied' | 'error';

export function CopyButton({
  value,
  label = en.common.copy,
  copiedLabel = en.common.copied,
  errorLabel = en.common.copyError,
  className = '',
}: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>('idle');

  useEffect(() => {
    if (status !== 'copied') return;
    const timer = window.setTimeout(() => setStatus('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API is not available.');
      }
      await navigator.clipboard.writeText(value);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  };

  const announcement = status === 'copied' ? copiedLabel : status === 'error' ? errorLabel : '';

  return (
    <span className={`copy-button ${className}`.trim()}>
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        onClick={handleCopy}
        aria-label={label}
      >
        <Icon name={status === 'copied' ? 'check' : 'copy'} size={16} />
        <span>{status === 'copied' ? copiedLabel : label}</span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </span>
  );
}
