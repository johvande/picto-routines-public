import { DEFAULT_LOCALE, getMessages } from '@picto/i18n';
import { Direction } from 'radix-ui';
import type { ReactNode } from 'react';
import { IntlProvider } from 'react-intl';

interface I18nProviderProps {
  /** BCP 47 locale tag. Account locale selection lands with the settings stories. */
  locale?: string;
  children: ReactNode;
}

export function I18nProvider({ locale = DEFAULT_LOCALE, children }: I18nProviderProps) {
  return (
    <IntlProvider locale={locale} defaultLocale={DEFAULT_LOCALE} messages={getMessages(locale)}>
      {/* Every locale in the registry is in a left-to-right script (Latn, Grek, Cyrl); the
          Radix menus read the direction from here, so right-to-left stays a one-line change. */}
      <Direction.DirectionProvider dir="ltr">{children}</Direction.DirectionProvider>
    </IntlProvider>
  );
}
