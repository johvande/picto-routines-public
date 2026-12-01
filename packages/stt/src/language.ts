// Language handling (STT-02, ADR-0021): the account locale is the STT language. What the engine
// detects is only a hint for the parent and never replaces it, which matters for Dutch and
// French code-switching in Brussels.

/** ISO 639 language subtag of a BCP 47 locale (`nl-BE` gives `nl`), or undefined. */
export function sttLanguage(locale: string): string | undefined {
  try {
    return new Intl.Locale(locale).language;
  } catch {
    return undefined;
  }
}

/** Two or three lowercase letters: what Whisper-class engines report as a language. */
const LANGUAGE_SUBTAG = /^[a-z]{2,3}$/;

/**
 * The detected language when it is a language subtag other than the account language, else
 * null. The caller shows it as a suggestion only.
 */
export function languageHint(accountLanguage: string, detected: string | null): string | null {
  const language = detected?.trim().toLowerCase() ?? '';
  if (!LANGUAGE_SUBTAG.test(language) || language === accountLanguage) return null;
  return language;
}
