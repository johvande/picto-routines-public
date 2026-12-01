import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import {
  AGE_BANDS,
  AGE_BAND_MESSAGES,
  createChild,
  deleteChild,
  fetchChildren,
  isAgeBand,
  type Child,
  type NewChild,
} from './children-api';

// Child profiles page (S-20): a profile per child, with a nickname and an optional age band
// only (DM-04). Nicknames are the parent's own data and are shown as typed, each inside
// <bdi> so a right-to-left or mixed-direction nickname cannot reorder the text around it.

export type ChildrenState =
  | { status: 'loading' }
  | { status: 'login-required' }
  | { status: 'error' }
  | {
      status: 'loaded';
      children: Child[];
      addError?: 'invalid' | 'failed';
      /** An add request is running; the add button is disabled meanwhile. */
      adding?: boolean;
      /** Nickname of the child just added, announced in a status region. */
      added?: string;
      /** Child whose delete button was pressed once (asks for confirmation). */
      confirmDelete?: string;
      deleteError?: boolean;
    };

interface ChildrenViewProps {
  state: ChildrenState;
  onAdd: (child: NewChild) => void;
  onAskDelete: (id: string) => void;
  onCancelDelete: () => void;
  onDelete: (id: string) => void;
}

function ChildItem({
  child,
  confirming,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  child: Child;
  confirming: boolean;
  onAskDelete: (id: string) => void;
  onCancelDelete: () => void;
  onDelete: (id: string) => void;
}) {
  // Links and buttons are inline-flex (app.css), which drops the space between text and the
  // <bdi>: the <span> around each message keeps it one line of text ("voor Lukas").
  const nickname = <bdi>{child.nickname}</bdi>;
  return (
    <li>
      <h2>{nickname}</h2>
      {child.ageBand ? (
        <p>
          <FormattedMessage id={AGE_BAND_MESSAGES[child.ageBand]} />
        </p>
      ) : null}
      <p>
        <a href={`/children/${encodeURIComponent(child.id)}/start`}>
          <span>
            <FormattedMessage id="children.start" values={{ nickname }} />
          </span>
        </a>
      </p>
      {confirming ? (
        <p>
          {/* Shown after the first press: focus moves here, so keyboard users land on it. */}
          <button type="button" autoFocus onClick={() => onDelete(child.id)}>
            <span>
              <FormattedMessage id="children.deleteConfirm" values={{ nickname }} />
            </span>
          </button>{' '}
          <button type="button" onClick={onCancelDelete}>
            <FormattedMessage id="children.deleteCancel" />
          </button>
        </p>
      ) : (
        <p>
          <button type="button" onClick={() => onAskDelete(child.id)}>
            <span>
              <FormattedMessage id="children.delete" values={{ nickname }} />
            </span>
          </button>
        </p>
      )}
    </li>
  );
}

function AddChildForm({
  error,
  adding,
  added,
  onAdd,
}: {
  error?: 'invalid' | 'failed';
  adding?: boolean;
  added?: string;
  onAdd: (child: NewChild) => void;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nickname = form.get('nickname');
    const ageBand = form.get('ageBand');
    onAdd({
      nickname: typeof nickname === 'string' ? nickname : '',
      ageBand: isAgeBand(ageBand) ? ageBand : null,
    });
  };

  return (
    <section aria-labelledby="child-add-title">
      <h2 id="child-add-title">
        <FormattedMessage id="children.add.title" />
      </h2>
      <form onSubmit={submit}>
        <p>
          <label htmlFor="child-nickname">
            <FormattedMessage id="children.add.nicknameLabel" />
          </label>
          <input
            id="child-nickname"
            name="nickname"
            type="text"
            required
            autoComplete="off"
            aria-describedby="child-nickname-hint"
          />
        </p>
        <p id="child-nickname-hint">
          <FormattedMessage id="children.add.nicknameHint" />
        </p>
        <p>
          <label htmlFor="child-age-band">
            <FormattedMessage id="children.add.ageBandLabel" />
          </label>
          <select id="child-age-band" name="ageBand" defaultValue="">
            <FormattedMessage id="children.add.ageBandNone">
              {(text) => <option value="">{text}</option>}
            </FormattedMessage>
            {AGE_BANDS.map((band) => (
              <FormattedMessage key={band} id={AGE_BAND_MESSAGES[band]}>
                {(text) => <option value={band}>{text}</option>}
              </FormattedMessage>
            ))}
          </select>
        </p>
        {error ? (
          <p role="alert">
            <FormattedMessage
              id={error === 'invalid' ? 'children.add.errorInvalid' : 'children.add.errorFailed'}
            />
          </p>
        ) : null}
        {added !== undefined ? (
          <p role="status">
            <FormattedMessage id="children.add.done" values={{ nickname: <bdi>{added}</bdi> }} />
          </p>
        ) : null}
        <button type="submit" disabled={adding === true}>
          <FormattedMessage id="children.add.submit" />
        </button>
      </form>
    </section>
  );
}

export function ChildrenView({
  state,
  onAdd,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: ChildrenViewProps) {
  let body;
  if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="children.loading" />
      </p>
    );
  } else if (state.status === 'error') {
    body = (
      <p role="alert">
        <FormattedMessage id="children.error" />
      </p>
    );
  } else if (state.status === 'login-required') {
    body = (
      <p>
        <FormattedMessage id="children.loginRequired" />{' '}
        <a href="/login">
          <FormattedMessage id="children.login" />
        </a>
      </p>
    );
  } else {
    body = (
      <>
        {state.children.length === 0 ? (
          <p>
            <FormattedMessage id="children.empty" />
          </p>
        ) : (
          <ul>
            {state.children.map((child) => (
              <ChildItem
                key={child.id}
                child={child}
                confirming={state.confirmDelete === child.id}
                onAskDelete={onAskDelete}
                onCancelDelete={onCancelDelete}
                onDelete={onDelete}
              />
            ))}
          </ul>
        )}
        {state.deleteError ? (
          <p role="alert">
            <FormattedMessage id="children.deleteFailed" />
          </p>
        ) : null}
        {/* A new key after each add resets the form fields. */}
        <AddChildForm
          key={state.children.at(-1)?.id ?? ''}
          error={state.addError}
          adding={state.adding}
          added={state.added}
          onAdd={onAdd}
        />
      </>
    );
  }

  return (
    <main>
      <DocumentTitle id="documentTitle.children" />
      <h1>
        <FormattedMessage id="children.title" />
      </h1>
      <p>
        <FormattedMessage id="children.intro" />
      </p>
      {body}
    </main>
  );
}

export function ChildrenPage({ fetchImpl }: { fetchImpl?: typeof fetch }) {
  const [state, setState] = useState<ChildrenState>({ status: 'loading' });

  const load = useCallback(
    () =>
      fetchChildren(fetchImpl).then(
        (children) =>
          setState(
            children === 'login-required'
              ? { status: 'login-required' }
              : { status: 'loaded', children },
          ),
        () => setState({ status: 'error' }),
      ),
    [fetchImpl],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const onAdd = (input: NewChild) => {
    if (state.status !== 'loaded' || state.adding) return;
    setState({ ...state, adding: true, addError: undefined, added: undefined });
    void createChild(input, fetchImpl).then((result) => {
      if (result === 'login-required') return setState({ status: 'login-required' });
      if (typeof result === 'string') {
        return setState((s) =>
          s.status === 'loaded' ? { ...s, adding: false, addError: result } : s,
        );
      }
      setState((s) =>
        s.status === 'loaded'
          ? {
              status: 'loaded',
              children: [...s.children, result.child],
              added: result.child.nickname,
            }
          : s,
      );
    });
  };

  const onDelete = (id: string) => {
    void deleteChild(id, fetchImpl).then((result) => {
      if (result === 'failed') {
        return setState((s) => (s.status === 'loaded' ? { ...s, deleteError: true } : s));
      }
      setState((s) =>
        s.status === 'loaded'
          ? { status: 'loaded', children: s.children.filter((c) => c.id !== id) }
          : s,
      );
    });
  };

  return (
    <ChildrenView
      state={state}
      onAdd={onAdd}
      onAskDelete={(id) =>
        setState((s) => (s.status === 'loaded' ? { ...s, confirmDelete: id } : s))
      }
      onCancelDelete={() =>
        setState((s) => (s.status === 'loaded' ? { ...s, confirmDelete: undefined } : s))
      }
      onDelete={onDelete}
    />
  );
}
