// Consent wording before the first routine for a child (PRV-02, S-20). The text lives in
// the message files; the version names that text. The web app sends the version with the
// consent and the API stores it, so every stored consent names the wording the parent saw.
// Placeholder wording until the legal review (open question S20-1): change any of these
// messages only together with a new version, here and in the API accounts module.

export const CHILD_CONSENT_WORDING_VERSION = 'child-consent-draft-1';

/**
 * Languages the consent wording exists in. The API stores the one the parent saw with the
 * consent and accepts only these (same list in the API accounts module, CONSENT_LOCALES).
 */
export const CHILD_CONSENT_LOCALES = ['nl', 'en'] as const;
export type ChildConsentLocale = (typeof CHILD_CONSENT_LOCALES)[number];

/**
 * The language of the consent wording a page in `localeTag` shows. Languages without the
 * consent text fall back to Dutch, like every message (getMessages).
 */
export function consentWordingLocale(localeTag: string): ChildConsentLocale {
  let language: string;
  try {
    language = new Intl.Locale(localeTag).language;
  } catch {
    return 'nl';
  }
  return CHILD_CONSENT_LOCALES.find((l) => l === language) ?? 'nl';
}

/** The messages that make up the consent wording of this version. */
export const CHILD_CONSENT_MESSAGE_IDS = [
  'children.consent.title',
  'children.consent.draftNotice',
  'children.consent.body',
  'children.consent.withdraw',
  'children.consent.checkbox',
  'children.consent.submit',
] as const;
