import logoUrl from '../../OrbitPay AI Orbital Fintech Logo.png';
import { en } from '../locales/en';

interface BrandProps {
  className?: string | undefined;
  compact?: boolean | undefined;
}

export function Brand({ className = '', compact = false }: BrandProps) {
  return (
    <div className={`brand ${compact ? 'brand--compact' : ''} ${className}`.trim()}>
      <img className="brand__logo" src={logoUrl} alt="" width={40} height={40} aria-hidden="true" />
      <span className="brand__text">
        <span className="brand__name">{en.brand.name}</span>
        {!compact ? <span className="brand__tagline">{en.brand.tagline}</span> : null}
      </span>
    </div>
  );
}
