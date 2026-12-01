import type { LocaleRegistry } from '@picto/i18n';
import { FormattedMessage } from 'react-intl';
import { voiceInputAvailable } from './voice';

interface VoiceInputButtonProps {
  /** Account locale (BCP 47). */
  locale: string;
  /** Starts recording. The recorder and the editor are S-28. */
  onRecord: () => void;
  /** Injected in tests; defaults to config/locales.json. */
  registry?: LocaleRegistry;
}

/** The voice input button, or nothing for a locale without voice input. */
export function VoiceInputButton({ locale, onRecord, registry }: VoiceInputButtonProps) {
  if (!voiceInputAvailable(locale, registry)) return null;
  return (
    <button type="button" onClick={onRecord}>
      <FormattedMessage id="voice.record" />
    </button>
  );
}
