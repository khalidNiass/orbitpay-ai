import { useEffect, useRef, useState } from 'react';
import { en } from '../../locales/en';
import { Icon } from '../ui';
import type { IconName } from '../ui/Icon';

const stepIcons: readonly IconName[] = ['sparkles', 'list', 'shield', 'globe'];

export function PaymentJourney() {
  const journey = en.landing.journey;
  const [activeStep, setActiveStep] = useState(0);
  const stepRefs = useRef<Array<HTMLLIElement | null>>([]);

  useEffect(() => {
    const compactQuery = window.matchMedia('(max-width: 900px)');
    let frame = 0;
    let stopTracking = () => {};

    const updateActiveStep = () => {
      frame = 0;
      const focusY = window.innerHeight * 0.42;
      let closestIndex = 0;
      let closestDistance = Number.POSITIVE_INFINITY;

      stepRefs.current.forEach((element, index) => {
        if (!element) return;
        const rect = element.getBoundingClientRect();
        const distance = Math.abs(rect.top + rect.height / 2 - focusY);
        if (distance < closestDistance) {
          closestDistance = distance;
          closestIndex = index;
        }
      });

      setActiveStep((current) => (current === closestIndex ? current : closestIndex));
    };

    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(updateActiveStep);
    };

    const startTracking = () => {
      if (compactQuery.matches) {
        setActiveStep(0);
        return;
      }

      updateActiveStep();
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll);
      stopTracking = () => {
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        if (frame) {
          window.cancelAnimationFrame(frame);
          frame = 0;
        }
      };
    };

    const onModeChange = () => {
      stopTracking();
      stopTracking = () => {};
      startTracking();
    };

    startTracking();
    compactQuery.addEventListener('change', onModeChange);

    return () => {
      compactQuery.removeEventListener('change', onModeChange);
      stopTracking();
    };
  }, []);

  const step = journey.steps[activeStep] ?? journey.steps[0];
  const previewBody = 'previewBody' in step ? step.previewBody : null;
  const icon = stepIcons[activeStep] ?? 'sparkles';

  return (
    <section className="landing-section journey" id="journey" aria-labelledby="journey-title">
      <div className="container">
        <header className="landing-section__head" data-reveal>
          <p className="landing-eyebrow">{journey.eyebrow}</p>
          <h2 className="landing-section__title" id="journey-title">
            {journey.title}
          </h2>
          <p className="journey__note">
            <Icon name="info" size={14} />
            {journey.note}
          </p>
        </header>

        <div className="journey__layout">
          <div className="journey__stage-wrap" data-reveal>
            <div className="journey-stage" role="img" aria-label={step.previewLabel}>
              <div className="journey-stage__bar">
                <span className="journey-stage__bar-label">{journey.previewEyebrow}</span>
              </div>

              <div className="journey-stage__screen">
                <div className="journey-stage__content" key={activeStep}>
                  <span className="journey-stage__icon">
                    <Icon name={icon} size={24} />
                  </span>

                  {step.previewRows && step.previewRows.length > 0 ? (
                    <div className="journey-stage__review">
                      <div className="journey-stage__copy">
                        <p className="journey-stage__kicker">{step.previewTitle}</p>
                        {previewBody ? <p className="journey-stage__text">{previewBody}</p> : null}
                      </div>
                      <ul className="journey-stage__rows">
                        {step.previewRows.map((row) => (
                          <li className="journey-stage__row" key={row.label}>
                            <span>{row.label}</span>
                            <span className="journey-stage__row-value">{row.value}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : activeStep === 0 ? (
                    <div className="journey-stage__prompt">
                      <p className="journey-stage__bubble">{step.previewTitle}</p>
                      {previewBody ? <p className="journey-stage__text">{previewBody}</p> : null}
                      <div className="journey-stage__skeleton" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                  ) : (
                    <div className="journey-stage__focus">
                      <p className="journey-stage__kicker">{step.previewTitle}</p>
                      {previewBody ? <p className="journey-stage__text">{previewBody}</p> : null}
                    </div>
                  )}
                </div>
              </div>

              <div className="journey-stage__footer">
                <div className="journey-stage__dots" aria-hidden="true">
                  {journey.steps.map((item, index) => (
                    <span
                      className={`journey-stage__dot ${
                        index === activeStep ? 'journey-stage__dot--active' : ''
                      }`.trim()}
                      key={item.title}
                    />
                  ))}
                </div>
                <span className="journey-stage__count tabular">
                  {String(activeStep + 1).padStart(2, '0')} /{' '}
                  {String(journey.steps.length).padStart(2, '0')}
                </span>
              </div>
            </div>
          </div>

          <ol className="journey__steps">
            {journey.steps.map((item, index) => (
              <li
                key={item.title}
                ref={(element) => {
                  stepRefs.current[index] = element;
                }}
                className={`journey-step ${
                  index === activeStep ? 'journey-step--active' : ''
                }`.trim()}
              >
                <span className="journey-step__number tabular" aria-hidden="true">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <div className="journey-step__copy">
                  <h3 className="journey-step__title">{item.title}</h3>
                  <p className="journey-step__body">{item.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
