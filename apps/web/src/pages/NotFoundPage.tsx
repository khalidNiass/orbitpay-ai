import { Link } from 'react-router-dom';
import { en } from '../locales/en';
import { Brand } from '../components/Brand';
import { Icon } from '../components/ui';

export function NotFoundPage() {
  return (
    <div className="not-found">
      <a className="skip-link" href="#main-content">
        {en.common.skipToContent}
      </a>
      <main id="main-content" className="container not-found__inner" tabIndex={-1}>
        <Brand />
        <p className="not-found__code">404</p>
        <h1>{en.notFound.title}</h1>
        <p className="not-found__body">{en.notFound.body}</p>
        <Link className="btn btn--primary btn--md" to="/">
          <Icon name="arrow-right" size={18} />
          <span className="btn__label">{en.notFound.action}</span>
        </Link>
      </main>
    </div>
  );
}
