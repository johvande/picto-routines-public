import { localeRegistry, type LocaleRegistry } from '@picto/i18n';

/**
 * Voice input is offered only for locales with `voice: true` in the registry (STT-01: a
 * language gets voice after its STT eval passes, QA-03). Text input works for every language.
 * The API refuses uploads for other locales as well (`voice-not-enabled`).
 */
export function voiceInputAvailable(
  locale: string,
  registry: LocaleRegistry = localeRegistry,
): boolean {
  return locale !== '' && registry.get(locale)?.voice === true;
}
