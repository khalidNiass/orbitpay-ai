import { en } from '../../locales/en';
import { Brand } from '../Brand';
import { Icon } from '../ui';
import type { IconName } from '../ui/Icon';

const fieldIcons: readonly IconName[] = ['wallet', 'globe', 'list'];

export function HeroDashboardPreview() {
  const preview = en.landing.hero.preview;

  return (
    <div className="hero-preview-wrap">
      <div className="hero-preview-ambient" aria-hidden="true">
        <span className="hero-preview-ambient__orb hero-preview-ambient__orb--a" />
        <span className="hero-preview-ambient__orb hero-preview-ambient__orb--b" />
        <span className="hero-preview-ambient__ring" />
      </div>
      <div className="hero-preview-glow" aria-hidden="true" />
      <div className="hero-preview" role="img" aria-label={preview.label}>
        <div className="hero-preview__chrome">
          <div className="hero-preview__brand">
            <Brand compact />
          </div>
          <div className="hero-preview__tabs">
            {preview.tabs.map((tab, index) => (
              <span
                key={tab}
                className={`hero-preview__tab ${
                  index === preview.tabs.length - 1 ? 'hero-preview__tab--active' : ''
                }`.trim()}
              >
                {tab}
              </span>
            ))}
          </div>
          <div className="hero-preview__meta">
            <span className="hero-preview__network">
              <span className="hero-preview__network-dot" />
              {preview.network}
            </span>
            <span className="hero-preview__pill">{preview.previewBadge}</span>
          </div>
        </div>

        <div className="hero-preview__body">
          <div className="hero-preview__main">
            <div className="hero-preview__heading">
              <div>
                <p className="hero-preview__eyebrow">{preview.eyebrow}</p>
                <p className="hero-preview__title">{preview.title}</p>
              </div>
              <span className="hero-preview__chip">
                <Icon name="sparkles" size={13} />
                {preview.chip}
              </span>
            </div>

            <div className="hero-preview__prompt">
              <span className="hero-preview__prompt-icon">
                <Icon name="sparkles" size={16} />
              </span>
              <span className="hero-preview__prompt-text">{preview.prompt}</span>
              <span className="hero-preview__prompt-action">
                <Icon name="arrow-right" size={15} />
              </span>
            </div>

            <div className="hero-preview__fields">
              {preview.fields.map((field, index) => (
                <div className="hero-preview__field" key={field.label}>
                  <span className="hero-preview__field-icon">
                    <Icon name={fieldIcons[index] ?? 'sparkles'} size={14} />
                  </span>
                  <span className="hero-preview__field-label">{field.label}</span>
                  <span className="hero-preview__field-value">{field.value}</span>
                </div>
              ))}
            </div>

            <p className="hero-preview__foot">
              <span className="hero-preview__foot-dot" />
              {preview.foot}
            </p>
          </div>

          <div className="hero-preview__side">
            <p className="hero-preview__side-label">{preview.journeyLabel}</p>
            <ol className="hero-preview__steps">
              {preview.journeySteps.map((step, index) => (
                <li
                  className={`hero-preview__step ${
                    index === 0 ? 'hero-preview__step--active' : ''
                  }`.trim()}
                  key={step.title}
                >
                  <span className="hero-preview__step-number tabular">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="hero-preview__step-copy">
                    <span className="hero-preview__step-title">{step.title}</span>
                    <span className="hero-preview__step-detail">{step.detail}</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="hero-preview__side-note">
              <Icon name="lock" size={13} />
              {preview.sideNote}
            </p>
          </div>
        </div>
      </div>

      <div className="hero-float hero-float--a" aria-hidden="true">
        <span className="hero-float__icon">
          <Icon name="shield" size={16} />
        </span>
        <span>{preview.floatA}</span>
      </div>
      <div className="hero-float hero-float--b" aria-hidden="true">
        <span className="hero-float__icon">
          <Icon name="globe" size={16} />
        </span>
        <span>{preview.floatB}</span>
      </div>
    </div>
  );
}
