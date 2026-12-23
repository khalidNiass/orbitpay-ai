import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { en } from '../locales/en';
import { LandingHeader } from '../components/landing/LandingHeader';
import { LandingFooter } from '../components/landing/LandingFooter';
import { HeroDashboardPreview } from '../components/landing/HeroDashboardPreview';
import { PaymentJourney } from '../components/landing/PaymentJourney';
import { StringField } from '../components/landing/StringField';
import { Icon } from '../components/ui';
import type { IconName } from '../components/ui/Icon';

const benefitIcons: readonly IconName[] = ['sparkles', 'shield', 'check'];
const securityIcons: readonly IconName[] = ['shield', 'lock', 'check'];
const assetIcons: readonly IconName[] = ['globe', 'lock'];

export function LandingPage() {
  const landingRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const landing = landingRef.current;
    if (!landing) return;

    const elements = Array.from(landing.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (typeof IntersectionObserver === 'undefined') {
      elements.forEach((element) => element.classList.add('is-visible'));
      return;
    }

    landing.classList.add('landing--enhanced');
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -7% 0px' },
    );

    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (window.matchMedia('(max-width: 767px)').matches) return;

    let frame = 0;
    const updateParallax = () => {
      frame = 0;
      const offset = Math.min(window.scrollY, 720);
      hero.style.setProperty('--hero-parallax', `${offset * -0.04}px`);
      hero.style.setProperty('--hero-glow-parallax', `${offset * 0.07}px`);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(updateParallax);
    };

    updateParallax();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="landing" id="top" ref={landingRef}>
      <a className="skip-link" href="#main-content">
        {en.common.skipToContent}
      </a>
      <LandingHeader />
      <main id="main-content" tabIndex={-1}>
        <section className="hero" aria-labelledby="hero-title" ref={heroRef}>
          <div className="hero__glow" aria-hidden="true" />
          <div className="hero__ambient" aria-hidden="true">
            <span className="hero__orb hero__orb--a" />
            <span className="hero__orb hero__orb--b" />
            <span className="hero__orb hero__orb--c" />
            <span className="hero__orbit hero__orbit--one" />
            <span className="hero__orbit hero__orbit--two" />
            <span className="hero__orbit hero__orbit--three" />
            <div className="hero__particles">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
          <StringField />
          <div className="container hero__inner">
            <div className="hero__copy">
              <p className="hero__eyebrow">
                <span className="hero__eyebrow-dot" aria-hidden="true" />
                {en.landing.hero.eyebrow}
              </p>
              <h1 className="hero__title" id="hero-title">
                {en.landing.hero.title}
              </h1>
              <p className="hero__subtitle">{en.landing.hero.subtitle}</p>
              <div className="hero__actions">
                <Link className="btn btn--primary btn--lg" to="/dashboard">
                  <span className="btn__label">{en.landing.hero.primaryCta}</span>
                  <Icon name="arrow-right" size={18} />
                </Link>
                <a className="btn btn--secondary btn--lg" href="#journey">
                  <span className="btn__label">{en.landing.hero.secondaryCta}</span>
                  <Icon name="chevron-down" size={17} />
                </a>
              </div>
              <p className="hero__note">
                <Icon name="info" size={15} />
                {en.landing.hero.note}
              </p>
            </div>
            <HeroDashboardPreview />
          </div>
        </section>

        <section
          className="landing-section landing-section--tinted features"
          id="features"
          aria-labelledby="features-title"
        >
          <div className="container">
            <header className="landing-section__head" data-reveal>
              <p className="landing-eyebrow">{en.landing.benefits.eyebrow}</p>
              <h2 className="landing-section__title" id="features-title">
                {en.landing.benefits.title}
              </h2>
            </header>

            <div className="benefits__grid">
              {en.landing.benefits.items.map((item, index) => (
                <article className="benefit-card" key={item.title} data-reveal>
                  <div className="benefit-card__top">
                    <span className="benefit-card__icon">
                      <Icon name={benefitIcons[index] ?? 'sparkles'} size={22} />
                    </span>
                    <span className="benefit-card__index tabular">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <h3 className="benefit-card__title">{item.title}</h3>
                  <p className="benefit-card__body">{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <PaymentJourney />

        <section
          className="landing-section security"
          id="security"
          aria-labelledby="security-title"
        >
          <div className="container">
            <div className="security-panel" data-reveal>
              <div className="security-panel__copy">
                <p className="landing-eyebrow">{en.landing.security.eyebrow}</p>
                <h2 className="landing-section__title" id="security-title">
                  {en.landing.security.title}
                </h2>
                <p className="security-panel__body">{en.landing.security.intro}</p>
                <p className="security-panel__note">
                  <Icon name="info" size={14} />
                  {en.landing.security.note}
                </p>
              </div>

              <ul className="security-list">
                {en.landing.security.items.map((item, index) => (
                  <li className="security-list__item" key={item.title}>
                    <span className="security-list__icon">
                      <Icon name={securityIcons[index] ?? 'shield'} size={19} />
                    </span>
                    <div>
                      <h3 className="security-list__title">{item.title}</h3>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section
          className="landing-section landing-section--tinted assets"
          id="assets"
          aria-labelledby="assets-title"
        >
          <div className="container">
            <header className="landing-section__head" data-reveal>
              <p className="landing-eyebrow">{en.landing.assets.eyebrow}</p>
              <h2 className="landing-section__title" id="assets-title">
                {en.landing.assets.title}
              </h2>
            </header>

            <div className="benefits__grid">
              {en.landing.assets.items.map((item, index) => (
                <article className="benefit-card" key={item.title} data-reveal>
                  <div className="benefit-card__top">
                    <span className="benefit-card__icon">
                      <Icon name={assetIcons[index] ?? 'globe'} size={22} />
                    </span>
                    <span className="benefit-card__index tabular">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <h3 className="benefit-card__title">{item.title}</h3>
                  <p className="benefit-card__body">{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          className="landing-section final-cta"
          id="final-cta"
          aria-labelledby="final-cta-title"
        >
          <div className="container">
            <div className="cta-panel" data-reveal>
              <h2 className="cta-panel__title" id="final-cta-title">
                {en.landing.finalCta.title}
              </h2>
              <p className="cta-panel__body">{en.landing.finalCta.body}</p>
              <div className="cta-panel__actions">
                <Link className="btn btn--primary btn--lg" to="/dashboard">
                  <span className="btn__label">{en.landing.finalCta.button}</span>
                  <Icon name="arrow-right" size={18} />
                </Link>
                <a className="btn btn--secondary btn--lg" href="#top">
                  <span className="btn__label">{en.landing.finalCta.secondary}</span>
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
