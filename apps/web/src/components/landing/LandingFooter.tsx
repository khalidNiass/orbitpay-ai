import { Link } from 'react-router-dom';
import { en } from '../../locales/en';
import { Brand } from '../Brand';

export function LandingFooter() {
  return (
    <footer className="landing-footer">
      <div className="container">
        <div className="landing-footer__top">
          <div className="landing-footer__brand">
            <Brand />
            <p className="landing-footer__tagline">{en.landing.footer.tagline}</p>
          </div>

          <nav className="landing-footer__nav" aria-label={en.landing.footer.navLabel}>
            <div className="landing-footer__col">
              <h2 className="landing-footer__title">{en.landing.footer.product}</h2>
              <ul className="landing-footer__links">
                <li>
                  <a href="#journey">{en.landing.footer.journey}</a>
                </li>
                <li>
                  <a href="#benefits">{en.landing.footer.benefits}</a>
                </li>
                <li>
                  <a href="#security">{en.landing.footer.security}</a>
                </li>
              </ul>
            </div>
            <div className="landing-footer__col">
              <h2 className="landing-footer__title">{en.landing.footer.support}</h2>
              <ul className="landing-footer__links">
                <li>
                  <Link to="/support">{en.landing.footer.help}</Link>
                </li>
              </ul>
            </div>
          </nav>
        </div>

        <div className="landing-footer__bottom">
          <p>{en.common.footerCopyright}</p>
          <p>{en.landing.footer.network}</p>
        </div>
      </div>
    </footer>
  );
}
