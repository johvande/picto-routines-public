import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import {
  clearSnapshotName,
  fetchHistory,
  restoreVersion,
  setSnapshotName,
  type History,
  type NameResult,
} from './library-api';
import { ConsentNotice } from './RoutineListPage';

// Version history of one routine (S-29, DM-03): every saved version, newest first. Restoring
// an older version stores it again as the newest one, so nothing is lost (history is
// append-only). Any version can get a name, such as "schooldagen" or "vakantie". Names and
// titles sit in <bdi>. Native controls only.

// The 80-character limit of a name counts code points; the server checks it (400 answers the
// "1 to 80 characters" notice). No maxLength on the field: it counts UTF-16 units and would cut
// names in scripts outside the Basic Multilingual Plane short (C5).

export type HistoryNotice =
  | { kind: 'restored'; from: number; version: number }
  | {
      kind:
        | 'conflict'
        | 'failed'
        | 'name-saved'
        | 'name-cleared'
        | 'name-taken'
        | 'invalid'
        | 'consent-required';
    };

export type HistoryState =
  | { status: 'loading' | 'login-required' | 'not-found' | 'error' }
  | { status: 'ready'; history: History; busy?: boolean; notice?: HistoryNotice };

const NOTICE_MESSAGES = {
  conflict: 'history.conflict',
  failed: 'history.failed',
  'name-saved': 'history.nameSaved',
  'name-cleared': 'history.nameCleared',
  'name-taken': 'history.nameTaken',
  invalid: 'history.nameInvalid',
} as const;

const ALERTS = new Set(['conflict', 'failed', 'name-taken', 'invalid']);

function Notice({ notice, childId }: { notice: HistoryNotice; childId: string }) {
  if (notice.kind === 'consent-required') return <ConsentNotice childId={childId} />;
  if (notice.kind === 'restored') {
    return (
      <p role="status">
        <FormattedMessage
          id="history.restored"
          values={{ from: notice.from, version: notice.version }}
        />
      </p>
    );
  }
  return (
    <p role={ALERTS.has(notice.kind) ? 'alert' : 'status'}>
      <FormattedMessage id={NOTICE_MESSAGES[notice.kind]} />
    </p>
  );
}

/** The value of a named form control, read without FormData so tests need no DOM. */
const fieldValue = (form: HTMLFormElement, name: string): string => {
  const item = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof item?.value === 'string' ? item.value : '';
};

export function RoutineHistoryView({
  childId,
  routineId,
  state,
  onRestore,
  onSaveName,
  onClearName,
}: {
  childId: string;
  routineId: string;
  state: HistoryState;
  onRestore: (version: number) => void;
  onSaveName: (version: number, name: string) => void;
  onClearName: (version: number) => void;
}) {
  const child = encodeURIComponent(childId);
  const routine = encodeURIComponent(routineId);
  let heading;
  let body;
  if (state.status === 'ready') {
    const { history } = state;
    const title =
      history.title === null ? (
        <bdi>
          <FormattedMessage id="history.untitled" />
        </bdi>
      ) : (
        <bdi>{history.title}</bdi>
      );
    const latest = history.versions[0]?.version;
    heading = <FormattedMessage id="history.title" values={{ title }} />;
    body = (
      <>
        <p>
          <FormattedMessage id="history.intro" />
        </p>
        {state.notice ? <Notice notice={state.notice} childId={childId} /> : null}
        <ol className="routine-history" reversed>
          {history.versions.map((v) => {
            const submit = (event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              onSaveName(v.version, fieldValue(event.currentTarget, 'name'));
            };
            const fieldId = `version-name-${v.version}`;
            return (
              <li key={v.version}>
                <p id={`version-${v.version}`}>
                  <FormattedMessage
                    id="history.item"
                    values={{ version: v.version, savedAt: new Date(v.savedAt) }}
                  />
                  {v.version === latest ? (
                    <>
                      {' '}
                      <strong>
                        <FormattedMessage id="history.current" />
                      </strong>
                    </>
                  ) : null}
                </p>
                {v.name !== null ? (
                  <p>
                    <FormattedMessage id="history.named" values={{ name: <bdi>{v.name}</bdi> }} />
                  </p>
                ) : null}
                {v.version !== latest ? (
                  <p>
                    <button
                      type="button"
                      disabled={state.busy}
                      aria-describedby={`version-${v.version}`}
                      onClick={() => onRestore(v.version)}
                    >
                      <FormattedMessage id="history.restore" />
                    </button>
                  </p>
                ) : null}
                {/* Keyed on the stored name, so a saved or removed name resets the field even
                    after the parent typed in it (an uncontrolled field keeps typed text). */}
                <form key={`${v.version}:${v.name ?? ''}`} onSubmit={submit}>
                  <label htmlFor={fieldId}>
                    <FormattedMessage id="history.nameLabel" values={{ version: v.version }} />
                  </label>{' '}
                  <input
                    id={fieldId}
                    name="name"
                    type="text"
                    required
                    defaultValue={v.name ?? ''}
                    dir="auto"
                  />{' '}
                  <button type="submit" disabled={state.busy}>
                    <FormattedMessage id="history.saveName" />
                  </button>
                  {v.name !== null ? (
                    <>
                      {' '}
                      <button
                        type="button"
                        disabled={state.busy}
                        onClick={() => onClearName(v.version)}
                      >
                        <FormattedMessage id="history.clearName" />
                      </button>
                    </>
                  ) : null}
                </form>
              </li>
            );
          })}
        </ol>
        <p>
          <a href={`/routines/${routine}?child=${child}`}>
            <FormattedMessage id="history.open" />
          </a>
        </p>
      </>
    );
  } else {
    heading = <FormattedMessage id="library.history" />;
    if (state.status === 'loading') {
      body = (
        <p aria-busy="true">
          <FormattedMessage id="history.loading" />
        </p>
      );
    } else if (state.status === 'login-required') {
      body = (
        <p>
          <FormattedMessage id="library.loginRequired" />{' '}
          <a href="/login">
            <FormattedMessage id="library.login" />
          </a>
        </p>
      );
    } else {
      body = (
        <p role="alert">
          <FormattedMessage id={state.status === 'error' ? 'history.error' : 'history.notFound'} />
        </p>
      );
    }
  }
  return (
    <main>
      <DocumentTitle id="documentTitle.routineHistory" />
      <h1>{heading}</h1>
      {body}
      <p>
        <a href={`/children/${child}/routines`}>
          <FormattedMessage id="history.back" />
        </a>
      </p>
    </main>
  );
}

/** A name answer as the notice the page shows. */
const nameNotice = (result: NameResult, cleared: boolean): HistoryNotice => {
  if (result === 'saved') return { kind: cleared ? 'name-cleared' : 'name-saved' };
  if (result === 'name-taken' || result === 'invalid' || result === 'consent-required') {
    return { kind: result };
  }
  return { kind: 'failed' };
};

export function RoutineHistoryPage({
  childId,
  routineId,
  fetchImpl,
}: {
  childId: string;
  routineId: string;
  fetchImpl?: typeof fetch;
}) {
  const [state, setState] = useState<HistoryState>({ status: 'loading' });

  const load = useCallback(
    (notice?: HistoryNotice) =>
      fetchHistory(childId, routineId, fetchImpl).then((result) => {
        if (typeof result === 'string') {
          setState({ status: result === 'failed' ? 'error' : result });
        } else {
          setState({ status: 'ready', history: result, ...(notice && { notice }) });
        }
      }),
    [childId, routineId, fetchImpl],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const markBusy = () =>
    setState((s) =>
      s.status === 'ready' ? { status: 'ready', history: s.history, busy: true } : s,
    );
  const settle = (notice: HistoryNotice) =>
    setState((s) => (s.status === 'ready' ? { status: 'ready', history: s.history, notice } : s));

  const onRestore = (version: number) => {
    if (state.status !== 'ready' || state.busy) return;
    const latest = state.history.versions[0]?.version;
    if (latest === undefined) return;
    markBusy();
    void restoreVersion(childId, routineId, version, latest, fetchImpl).then((result) => {
      if (result === 'login-required') setState({ status: 'login-required' });
      else if (result === 'conflict') void load({ kind: 'conflict' });
      else if (result === 'failed' || result === 'consent-required') settle({ kind: result });
      else void load({ kind: 'restored', from: version, version: result.version });
    });
  };

  const afterName = (cleared: boolean) => (result: NameResult) => {
    if (result === 'login-required') setState({ status: 'login-required' });
    else if (result === 'saved') void load(nameNotice(result, cleared));
    else settle(nameNotice(result, cleared));
  };

  const onSaveName = (version: number, name: string) => {
    if (state.status !== 'ready' || state.busy) return;
    markBusy();
    void setSnapshotName(childId, routineId, version, name, fetchImpl).then(afterName(false));
  };

  const onClearName = (version: number) => {
    if (state.status !== 'ready' || state.busy) return;
    markBusy();
    void clearSnapshotName(childId, routineId, version, fetchImpl).then(afterName(true));
  };

  return (
    <RoutineHistoryView
      childId={childId}
      routineId={routineId}
      state={state}
      onRestore={onRestore}
      onSaveName={onSaveName}
      onClearName={onClearName}
    />
  );
}
