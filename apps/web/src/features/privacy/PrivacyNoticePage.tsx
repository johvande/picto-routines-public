import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router';
import type { MessageId } from '@picto/i18n';
import { DocumentTitle } from '../../DocumentTitle';

// Privacy notice (SEC-5, PRV-01 to PRV-07): what the app keeps, where, how long, and what the
// parent can do, in plain words. Readable without login. Every fact here matches the code and
// docs/privacy-requirements.md; change both together. The text is `draft-llm` until the legal
// check (PRV-03) and the native review (I18N-02); the page says so.

/** The inactivity purge (PRV-05, SEC-6): deletion after 12 months, warning 30 days before. */
export const INACTIVITY_MONTHS = 12;
export const INACTIVITY_WARNING_DAYS = 30;

/** The Belgian data protection authority, where a parent can complain (GDPR art. 77). */
export const DPA_URL = 'https://www.gegevensbeschermingsautoriteit.be';

const SECTIONS: readonly { title: MessageId; items: readonly MessageId[] }[] = [
  {
    title: 'privacyNotice.stored.title',
    items: [
      'privacyNotice.stored.email',
      'privacyNotice.stored.children',
      'privacyNotice.stored.routines',
      'privacyNotice.stored.choices',
    ],
  },
  {
    title: 'privacyNotice.notStored.title',
    items: [
      'privacyNotice.notStored.voice',
      'privacyNotice.notStored.tracking',
      'privacyNotice.notStored.device',
    ],
  },
  {
    title: 'privacyNotice.where.title',
    items: ['privacyNotice.where.eu', 'privacyNotice.where.nonEu', 'privacyNotice.where.device'],
  },
];

export function PrivacyNoticePage() {
  return (
    <main>
      <DocumentTitle id="documentTitle.privacyNotice" />
      <h1>
        <FormattedMessage id="privacyNotice.title" />
      </h1>
      <p>
        <FormattedMessage id="privacyNotice.draft" />
      </p>
      <p>
        <FormattedMessage id="privacyNotice.intro" />
      </p>
      {SECTIONS.map((section) => (
        <section key={section.title} aria-labelledby={section.title}>
          <h2 id={section.title}>
            <FormattedMessage id={section.title} />
          </h2>
          <ul>
            {section.items.map((item) => (
              <li key={item}>
                <FormattedMessage id={item} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section aria-labelledby="privacyNotice.howLong.title">
        <h2 id="privacyNotice.howLong.title">
          <FormattedMessage id="privacyNotice.howLong.title" />
        </h2>
        <ul>
          <li>
            <FormattedMessage id="privacyNotice.howLong.untilDeleted" />
          </li>
          <li>
            <FormattedMessage
              id="privacyNotice.howLong.inactive"
              values={{ months: INACTIVITY_MONTHS, days: INACTIVITY_WARNING_DAYS }}
            />
          </li>
        </ul>
      </section>
      <section aria-labelledby="privacyNotice.rights.title">
        <h2 id="privacyNotice.rights.title">
          <FormattedMessage id="privacyNotice.rights.title" />
        </h2>
        <ul>
          <li>
            <Link to="/settings/account">
              <FormattedMessage id="privacyNotice.rights.download" />
            </Link>
          </li>
          <li>
            <Link to="/settings/privacy">
              <FormattedMessage id="privacyNotice.rights.choices" />
            </Link>
          </li>
          <li>
            <FormattedMessage id="privacyNotice.rights.improve" />
          </li>
          <li>
            <a href={DPA_URL} rel="noopener noreferrer">
              <FormattedMessage id="privacyNotice.rights.complaint" />
            </a>
          </li>
        </ul>
      </section>
      <p>
        <Link to="/">
          <FormattedMessage id="privacyNotice.back" />
        </Link>
      </p>
    </main>
  );
}
