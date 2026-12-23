import { Outlet } from 'react-router-dom';

/**
 * Layout wrapper for the signed-in application routes.
 *
 * Each page decides what it can show from the wallet and session state, so the
 * wrapper only provides the shared content container. It must never show a
 * success state on its own.
 */
export function ProtectedRoute() {
  return (
    <div className="container app-content">
      <Outlet />
    </div>
  );
}
