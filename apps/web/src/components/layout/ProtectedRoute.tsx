import { Outlet } from 'react-router-dom';
import { en } from '../../locales/en';
import { Alert } from '../ui';

/**
 * Phase 2 pass-through wrapper. Real wallet authentication and route
 * protection are planned for Phase 5.
 */
export function ProtectedRoute() {
  return (
    <div className="container app-content">
      <Alert variant="info" className="preview-alert" title={en.common.phasePreview} role="note">
        {en.common.previewNotice}
      </Alert>
      <Outlet />
    </div>
  );
}
