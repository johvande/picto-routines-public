import type { MessageId, Messages } from '@picto/i18n';

/** The `<title>` a screen renders: the page name inside the `app.documentTitle` message. */
export const titleTag = (messages: Messages, page: MessageId): string =>
  `<title>${messages['app.documentTitle'].replace('{page}', messages[page])}</title>`;
