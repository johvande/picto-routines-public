import { useCallback, useEffect, useState } from 'react';
import { FormattedList, FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import { newRoutineAddress } from './editor-state';
import { deleteRoutine, duplicateRoutine, fetchRoutineList, type RoutineItem } from './library-api';

// Saved routines of one child (S-29, DM-03): each routine opens in the editor, shows its
// history (restore and named snapshots), can be duplicated, and can be deleted after a
// confirm step that names what goes (every version, name and stored PDF) and what stays (the
// symbols chosen for the child). Titles and names sit in <bdi>. Native controls only.

export type ListNotice = 'deleted' | 'duplicated' | 'failed' | 'consent-required';

export type RoutineListState =
  | { status: 'loading' | 'login-required' | 'not-found' | 'error' }
  | {
      status: 'ready';
      routines: RoutineItem[];
      /** The routine whose delete waits for the parent's yes. */
      confirming?: string;
      /** A duplicate or delete is running; the buttons wait. */
      busy?: boolean;
      notice?: ListNotice;
    };

/** The list after a delete answered. */
export function listAfterDelete(
  state: RoutineListState,
  routineId: string,
  result: 'deleted' | 'login-required' | 'failed',
): RoutineListState {
  if (result === 'login-required') return { status: 'login-required' };
  if (state.status !== 'ready') return state;
  const routines =
    result === 'deleted' ? state.routines.filter((r) => r.id !== routineId) : state.routines;
  return { status: 'ready', routines, notice: result };
}

/**
 * Duplicate, restore and naming need consent to the current wording (listing, history and
 * deletes do not, PRV-05); the notice links to the child's consent screen.
 */
export function ConsentNotice({ childId }: { childId: string }) {
  return (
    <p role="alert">
      <FormattedMessage id="routines.error.consentRequired" />{' '}
      <a href={`/children/${encodeURIComponent(childId)}/start`}>
        <FormattedMessage id="library.toConsent" />
      </a>
    </p>
  );
}

const Title = ({ title }: { title: string | null }) =>
  title === null ? (
    <bdi>
      <FormattedMessage id="library.untitled" />
    </bdi>
  ) : (
    <bdi>{title}</bdi>
  );

export function RoutineListView({
  childId,
  state,
  onDuplicate,
  onDelete,
  onConfirm,
  onCancel,
}: {
  childId: string;
  state: RoutineListState;
  onDuplicate: (routineId: string) => void;
  /** Asks for the confirm step. */
  onDelete: (routineId: string) => void;
  onConfirm: (routineId: string) => void;
  onCancel: () => void;
}) {
  const child = encodeURIComponent(childId);
  let body;
  if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="library.loading" />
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
  } else if (state.status === 'not-found' || state.status === 'error') {
    body = (
      <p role="alert">
        <FormattedMessage id={state.status === 'error' ? 'library.error' : 'library.notFound'} />
      </p>
    );
  } else if (state.status === 'ready') {
    body = (
      <>
        {state.notice === 'failed' ? (
          <p role="alert">
            <FormattedMessage id="library.failed" />
          </p>
        ) : state.notice === 'consent-required' ? (
          <ConsentNotice childId={childId} />
        ) : state.notice ? (
          <p role="status">
            <FormattedMessage id={`library.${state.notice}`} />
          </p>
        ) : null}
        {state.routines.length === 0 ? (
          <p>
            <FormattedMessage id="library.empty" />
          </p>
        ) : (
          <ul className="routine-list">
            {state.routines.map((r) => {
              const id = encodeURIComponent(r.id);
              const title = <Title title={r.title} />;
              return (
                <li key={r.id}>
                  <p id={`routine-${r.id}`}>
                    {r.stepCount === null ? (
                      <FormattedMessage
                        id="library.itemNoSteps"
                        values={{ title, version: r.version, updatedAt: new Date(r.updatedAt) }}
                      />
                    ) : (
                      <FormattedMessage
                        id="library.item"
                        values={{
                          title,
                          version: r.version,
                          steps: r.stepCount,
                          updatedAt: new Date(r.updatedAt),
                        }}
                      />
                    )}
                  </p>
                  {r.names.length > 0 ? (
                    <p>
                      <FormattedMessage
                        id="library.names"
                        values={{
                          names: (
                            <FormattedList
                              type="unit"
                              value={r.names.map((n) => (
                                <bdi key={n}>{n}</bdi>
                              ))}
                            />
                          ),
                        }}
                      />
                    </p>
                  ) : null}
                  <p>
                    <a href={`/routines/${id}?child=${child}`} aria-describedby={`routine-${r.id}`}>
                      <FormattedMessage id="library.open" />
                    </a>{' '}
                    <a
                      href={`/children/${child}/routines/${id}/history`}
                      aria-describedby={`routine-${r.id}`}
                    >
                      <FormattedMessage id="library.history" />
                    </a>{' '}
                    <button
                      type="button"
                      disabled={state.busy}
                      aria-describedby={`routine-${r.id}`}
                      onClick={() => onDuplicate(r.id)}
                    >
                      <FormattedMessage id="library.duplicate" />
                    </button>{' '}
                    <button
                      type="button"
                      disabled={state.busy}
                      aria-describedby={`routine-${r.id}`}
                      onClick={() => onDelete(r.id)}
                    >
                      <FormattedMessage id="library.delete" />
                    </button>
                  </p>
                  {state.confirming === r.id ? (
                    <div role="alertdialog" aria-labelledby={`confirm-${r.id}`}>
                      <p id={`confirm-${r.id}`}>
                        <FormattedMessage id="library.deleteConfirm" values={{ title }} />
                      </p>
                      <button type="button" disabled={state.busy} onClick={() => onConfirm(r.id)}>
                        <FormattedMessage id="library.deleteYes" />
                      </button>{' '}
                      <button type="button" disabled={state.busy} onClick={onCancel}>
                        <FormattedMessage id="library.deleteCancel" />
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </>
    );
  }
  return (
    <main>
      <DocumentTitle id="documentTitle.routineList" />
      <h1>
        <FormattedMessage id="library.title" />
      </h1>
      {body}
      <p>
        <a href={`/children/${child}/pdfs`}>
          <FormattedMessage id="library.storedPdfs" />
        </a>
      </p>
      <p>
        <a href={newRoutineAddress(childId)}>
          <FormattedMessage id="library.new" />
        </a>
      </p>
      <p>
        <a href="/children">
          <FormattedMessage id="library.back" />
        </a>
      </p>
    </main>
  );
}

export function RoutineListPage({
  childId,
  fetchImpl,
}: {
  childId: string;
  fetchImpl?: typeof fetch;
}) {
  const [state, setState] = useState<RoutineListState>({ status: 'loading' });

  const load = useCallback(
    (notice?: ListNotice) =>
      fetchRoutineList(childId, fetchImpl).then((result) => {
        if (typeof result === 'string') {
          setState({ status: result === 'failed' ? 'error' : result });
        } else {
          setState({ status: 'ready', routines: result.routines, ...(notice && { notice }) });
        }
      }),
    [childId, fetchImpl],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const busy = () =>
    setState((s) =>
      s.status === 'ready' ? { status: 'ready', routines: s.routines, busy: true } : s,
    );

  const onDuplicate = (routineId: string) => {
    busy();
    void duplicateRoutine(childId, routineId, fetchImpl).then((result) => {
      if (result === 'login-required') setState({ status: 'login-required' });
      else if (result === 'failed' || result === 'consent-required') {
        setState((s) => (s.status === 'ready' ? { ...s, busy: false, notice: result } : s));
      } else void load('duplicated');
    });
  };

  const onDelete = (routineId: string) =>
    setState((s) =>
      s.status === 'ready' ? { status: 'ready', routines: s.routines, confirming: routineId } : s,
    );
  const onCancel = () =>
    setState((s) => (s.status === 'ready' ? { status: 'ready', routines: s.routines } : s));
  const onConfirm = (routineId: string) => {
    setState((s) => (s.status === 'ready' ? { ...s, busy: true } : s));
    void deleteRoutine(childId, routineId, fetchImpl).then((result) =>
      setState((s) => listAfterDelete(s, routineId, result)),
    );
  };

  return (
    <RoutineListView
      childId={childId}
      state={state}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
