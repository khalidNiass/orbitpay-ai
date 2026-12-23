import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTheme } from './stores/themeStore';
import './styles/tokens.css';
import './styles/themes.css';
import './styles/base.css';
import './styles/utilities.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/wallet.css';
import './styles/dashboard.css';
import './styles/send-payment.css';
import './styles/transactions.css';
import './styles/assistant.css';
import './styles/landing.css';
import './styles/compact.css';

initTheme();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root was not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
