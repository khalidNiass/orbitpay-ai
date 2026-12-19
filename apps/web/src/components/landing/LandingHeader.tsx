import { en } from '../../locales/en';
import { useUiStore } from '../../stores/uiStore';
import { Brand } from '../Brand';
import { Button, ThemeToggle } from '../ui';

export function LandingHeader() {
  const openConnectDialog = useUiStore((state) => state.openConnectDialog);

  return (
    <header className="landing-header">
      <div className="container landing-header__inner">
        <a href="#top" className="landing-header__brand">
          <Brand />
        </a>
        <div className="landing-header__actions">
          <ThemeToggle />
          <Button
            size="sm"
            variant="primary"
            className="landing-header__connect"
            onClick={openConnectDialog}
            aria-label={en.common.connectWallet}
          >
            {en.common.connectWallet}
          </Button>
        </div>
      </div>
    </header>
  );
}
