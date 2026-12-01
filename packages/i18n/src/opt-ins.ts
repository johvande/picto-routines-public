// Opt-in wording for the privacy settings (S-21): (a) data may go to LLM providers outside
// the EU (PRV-04), (b) data may help improve the app (PRV-06). Two separate opt-ins, each
// with its own text and version. The web app sends the version with every change and the
// API stores it, so every consent record names the wording the parent saw.
// Placeholder wording until the legal review (open question S21-1): change any of these
// messages only together with a new version, here and in the API accounts module.
import { consentWordingLocale, type ChildConsentLocale } from './consent.js';

export const OPT_IN_IDS = ['non-eu-providers', 'model-improvement'] as const;
export type OptInId = (typeof OPT_IN_IDS)[number];

export const OPT_IN_WORDING_VERSIONS = {
  'non-eu-providers': 'non-eu-providers-draft-1',
  'model-improvement': 'model-improvement-draft-1',
} as const satisfies Record<OptInId, string>;

/** The messages that make up the wording of each opt-in version. */
export const OPT_IN_MESSAGE_IDS = {
  'non-eu-providers': [
    'settings.privacy.draftNotice',
    'settings.optIn.nonEu.title',
    'settings.optIn.nonEu.body',
    'settings.optIn.nonEu.providers',
    'settings.optIn.nonEu.revokeNote',
    'settings.optIn.nonEu.grant',
    'settings.optIn.nonEu.revoke',
  ],
  'model-improvement': [
    'settings.privacy.draftNotice',
    'settings.optIn.improve.title',
    'settings.optIn.improve.body',
    'settings.optIn.improve.revokeNote',
    'settings.optIn.improve.grant',
    'settings.optIn.improve.revoke',
  ],
} as const satisfies Record<OptInId, readonly string[]>;

/** Languages the opt-in wording exists in; the same list as the child consent. */
export type OptInLocale = ChildConsentLocale;

/** The language of the opt-in wording a page in `localeTag` shows (Dutch fallback). */
export const optInWordingLocale = (localeTag: string): OptInLocale =>
  consentWordingLocale(localeTag);

/**
 * Display name per router provider ID (packages/llm PROVIDER_IDS). The list of providers
 * itself comes from the router config through the API, never from the web app.
 */
export const PROVIDER_NAME_MESSAGE_IDS = {
  'self-hosted': 'settings.provider.selfHosted',
  openrouter: 'settings.provider.openrouter',
  openai: 'settings.provider.openai',
  gemini: 'settings.provider.gemini',
  anthropic: 'settings.provider.anthropic',
  mistral: 'settings.provider.mistral',
  xai: 'settings.provider.xai',
} as const;
