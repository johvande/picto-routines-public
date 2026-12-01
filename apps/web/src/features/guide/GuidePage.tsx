import type { MessageId } from '@picto/i18n';
import { useEffect, type ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router';
import { DocumentTitle } from '../../DocumentTitle';
import './guide.css';

// Tips and how-to for parents: why a routine in pictures helps, and how to make, print and
// use the cards at home. Plain text from the message files, no data and no session, so it
// reads the same logged in, logged out and offline. Planning help only: no therapy or
// medical claims (PRV-07). The wording follows the tips page of the PDF (`pdf.howTo.*`).

interface GuideSection {
  /** Anchor of the section, for the list at the top. */
  anchor: string;
  title: MessageId;
  items: readonly MessageId[];
}

export const GUIDE_SECTIONS = [
  {
    anchor: 'guide-why',
    title: 'guide.why.title',
    items: ['guide.why.item1', 'guide.why.item2', 'guide.why.item3'],
  },
  {
    anchor: 'guide-make',
    title: 'guide.make.title',
    items: [
      'guide.make.item1',
      'guide.make.item2',
      'guide.make.item3',
      'guide.make.item4',
      'guide.make.item5',
      'guide.make.item6',
    ],
  },
  {
    anchor: 'guide-picture',
    title: 'guide.picture.title',
    items: [
      'guide.picture.item1',
      'guide.picture.item2',
      'guide.picture.item3',
      'guide.picture.item4',
    ],
  },
  {
    anchor: 'guide-layout',
    title: 'guide.layout.title',
    items: ['guide.layout.item1', 'guide.layout.item2', 'guide.layout.item3', 'guide.layout.item4'],
  },
  {
    anchor: 'guide-print',
    title: 'guide.print.title',
    items: ['guide.print.item1', 'guide.print.item2', 'guide.print.item3', 'guide.print.item4'],
  },
  {
    anchor: 'guide-use',
    title: 'guide.use.title',
    items: [
      'guide.use.item1',
      'guide.use.item2',
      'guide.use.item3',
      'guide.use.item4',
      'guide.use.item5',
      'guide.use.item6',
    ],
  },
  {
    anchor: 'guide-change',
    title: 'guide.change.title',
    items: [
      'guide.change.item1',
      'guide.change.item2',
      'guide.change.item3',
      'guide.change.item4',
      'guide.change.item5',
    ],
  },
] as const satisfies readonly GuideSection[];

/** The `<b>` of a tip: its first words, so a parent can skim the page. */
const bold = (chunks: ReactNode) => <strong>{chunks}</strong>;

export function GuidePage() {
  // A link straight to a section (bookmark, refresh, shared link): the browser looks for the
  // heading before this page is drawn and finds nothing, so jump to it once after the first draw.
  useEffect(() => {
    const anchor = window.location.hash.slice(1);
    if (!GUIDE_SECTIONS.some((section) => section.anchor === anchor)) return;
    document.getElementById(anchor)?.scrollIntoView();
  }, []);

  return (
    <main className="guide">
      <DocumentTitle id="documentTitle.guide" />
      <h1>
        <FormattedMessage id="guide.title" />
      </h1>
      <p>
        <FormattedMessage id="guide.intro" />
      </p>
      <nav aria-labelledby="guide-contents">
        <h2 id="guide-contents">
          <FormattedMessage id="guide.contents" />
        </h2>
        <ul>
          {GUIDE_SECTIONS.map((section) => (
            <li key={section.anchor}>
              <a href={`#${section.anchor}`}>
                <FormattedMessage id={section.title} />
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {GUIDE_SECTIONS.map((section) => (
        <section key={section.anchor} aria-labelledby={section.anchor}>
          <h2 id={section.anchor} tabIndex={-1}>
            <FormattedMessage id={section.title} />
          </h2>
          <ul>
            {section.items.map((item) => (
              <li key={item}>
                <FormattedMessage id={item} values={{ b: bold }} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="guide-note">
        <FormattedMessage id="guide.note" />
      </p>
      <p>
        <Link to="/">
          <FormattedMessage id="guide.start" />
        </Link>
      </p>
    </main>
  );
}
