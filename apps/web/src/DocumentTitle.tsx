import type { MessageId } from '@picto/i18n';
import { useIntl } from 'react-intl';

// The browser tab title of a screen, localised. React 19 hoists a <title> rendered anywhere
// into the document head and replaces it when the screen changes. Titles never carry a
// child's nickname: browsers keep them in history and may sync it.

export function DocumentTitle({ id }: { id: MessageId }) {
  const intl = useIntl();
  const title = intl.formatMessage(
    { id: 'app.documentTitle' },
    { page: intl.formatMessage({ id }) },
  );
  return <title>{title}</title>;
}
