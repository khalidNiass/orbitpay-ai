import { en } from '../../locales/en';

export function RouteFallback() {
  return (
    <p className="route-fallback" role="status" aria-live="polite">
      <span className="btn__spinner" aria-hidden="true" />
      {en.common.loadingPage}
    </p>
  );
}
