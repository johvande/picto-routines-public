import { createContext, useContext, useEffect, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import {
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router';
import { RoutineBarContext, type RoutineBarInfo } from './components/routine-bar';
import { TopBar } from './components/TopBar';
import { DocumentTitle } from './DocumentTitle';
import { AccountPage } from './features/account/AccountPage';
import { fetchMe, logOut, type SessionState } from './features/auth/auth-api';
import { FinishLoginPage } from './features/auth/FinishLoginPage';
import { LoginPage } from './features/auth/LoginPage';
import { ChildStartPage } from './features/children/ChildStartPage';
import { ChildrenPage } from './features/children/ChildrenPage';
import { CreditsPage } from './features/credits/CreditsPage';
import { GuidePage } from './features/guide/GuidePage';
import { PrivacyNoticePage } from './features/privacy/PrivacyNoticePage';
import { RoutineEditorPage } from './features/routines/RoutineEditorPage';
import { RoutineHistoryPage } from './features/routines/RoutineHistoryPage';
import { RoutineListPage } from './features/routines/RoutineListPage';
import { SavedPdfsPage } from './features/saved/SavedPdfsPage';
import { PrivacySettingsPage } from './features/settings/PrivacySettingsPage';
import { StoredPdfsPage } from './features/stored-pdfs/StoredPdfsPage';

/** Decodes one path segment; a malformed percent-escape gives undefined. */
function decodedId(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

/**
 * The value of a `:name` route parameter, or undefined when a segment of the address has a
 * malformed percent-escape (the router would hand back the raw text). Such addresses act like
 * `/`, as the home page did before.
 */
function useDecodedParam(name: string): string | undefined {
  const { pathname } = useLocation();
  const params = useParams();
  if (pathname.split('/').some((segment) => decodedId(segment) === undefined)) return undefined;
  return params[name];
}

function useChildParam(): string | undefined {
  const [search] = useSearchParams();
  return search.get('child') ?? undefined;
}

function ChildStartRoute() {
  const childId = useDecodedParam('childId');
  return childId === undefined ? <EditorRoute /> : <ChildStartPage childId={childId} />;
}

function RoutineListRoute() {
  const childId = useDecodedParam('childId');
  return childId === undefined ? <EditorRoute /> : <RoutineListPage childId={childId} />;
}

function StoredPdfsRoute() {
  const childId = useDecodedParam('childId');
  return childId === undefined ? <EditorRoute /> : <StoredPdfsPage childId={childId} />;
}

function RoutineHistoryRoute() {
  const childId = useDecodedParam('childId');
  const routineId = useDecodedParam('routineId');
  if (childId === undefined || routineId === undefined) return <EditorRoute />;
  return <RoutineHistoryPage childId={childId} routineId={routineId} />;
}

/** The old address of a new routine: the type screen, keeping `?child=`. */
function NewRoutineRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/${search}`} replace />;
}

/** History state of an address the editor reported itself (design 6.4). */
export interface EditorLocationState {
  /** The key of the editor that reported it, so that editor stays on screen. */
  editorSession: string;
}

/**
 * The type screen (`/`) and a saved routine (`/routines/:routineId`): the login when logged
 * out, else the routine editor. Every editor address renders this one element type, so the
 * router keeps the editor mounted while it moves between them. An address the editor reports
 * replaces the history entry and carries the editor's key; any other navigation (menu, link,
 * Back) has none, so it opens a fresh editor.
 */
function EditorRoute() {
  const { session, refresh } = useContext(SessionContext);
  const location = useLocation();
  const navigate = useNavigate();
  const routineId = useDecodedParam('routineId');
  const childId = useChildParam();
  if (session.status === 'loading') {
    return (
      // The same title and heading as the editor's own loading state.
      <main className="routine-editor" aria-busy="true">
        <DocumentTitle id="documentTitle.routineEditor" />
        <h1>
          <FormattedMessage id="routines.editor.title" />
        </h1>
        <p>
          <FormattedMessage id="routines.editor.loading" />
        </p>
      </main>
    );
  }
  if (session.status === 'out') {
    return <LoginPage search={location.search} onSessionChange={refresh} />;
  }
  // `unknown` too: the editor's own load error or login-required state speaks.
  const key = (location.state as EditorLocationState | null)?.editorSession ?? location.key;
  const onAddress = (address: string) => {
    if (address === location.pathname + location.search) return;
    void navigate(address, { replace: true, state: { editorSession: key } });
  };
  return (
    <RoutineEditorPage key={key} childId={childId} routineId={routineId} onAddress={onAddress} />
  );
}

interface Session {
  /** The parent's session; `loading` until /me answers and during static rendering. */
  session: SessionState;
  /** True after a logout the API refused or that could not reach it. */
  logoutFailed: boolean;
  onLogout: () => void;
  /** Asks /me again, after a login or logout on the login pages. */
  refresh: () => void;
}

const SessionContext = createContext<Session>({
  session: { status: 'loading' },
  logoutFailed: false,
  onLogout: () => undefined,
  refresh: () => undefined,
});

/**
 * The session for the top bar and the type screen: fetched on mount and again when a login
 * page reports a login or logout. A logout goes to `/` (the
 * login once logged out), so a screen with the parent's data does not stay on view. A failed logout keeps the
 * session and says so.
 */
function useSession(): Session {
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionState>({ status: 'loading' });
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    fetchMe().then(
      (me) => {
        if (live) setSession(me ? { status: 'in', me } : { status: 'out' });
      },
      () => {
        if (live) setSession({ status: 'unknown' });
      },
    );
    return () => {
      live = false;
    };
  }, [version]);
  return {
    session,
    logoutFailed,
    refresh: () => {
      setLogoutFailed(false);
      setVersion((v) => v + 1);
    },
    onLogout: () => {
      setLogoutFailed(false);
      logOut().then(
        () => {
          setSession({ status: 'out' });
          void navigate('/');
        },
        () => setLogoutFailed(true),
      );
    },
  };
}

interface AppRoutesProps {
  /** Fragment (location.hash) of the mailed login link. main.tsx strips it from the address bar before rendering, so it comes in as a prop. */
  hash?: string;
}

/** The screens, on today's URLs. Needs a router around it. */
export function AppRoutes({ hash = '' }: AppRoutesProps) {
  const { search } = useLocation();
  const session = useSession();
  // The routine the editor has on screen, for the top bar (design 6.2).
  const [routineBar, setRoutineBar] = useState<RoutineBarInfo>();
  const [bar] = useState(() => ({ setRoutineBar }));
  return (
    <SessionContext value={session}>
      <RoutineBarContext value={bar}>
        <TopBar session={session.session} onLogout={session.onLogout} routine={routineBar} />
        {session.logoutFailed ? (
          <p
            role="alert"
            className="m-0 w-full self-stretch border-b border-line bg-surface px-4 py-3 font-sans text-danger"
          >
            <FormattedMessage id="auth.logoutFailed" />
          </p>
        ) : null}
        <div className="app-shell">
          <Routes>
            <Route caseSensitive path="/credits" element={<CreditsPage />} />
            <Route caseSensitive path="/guide" element={<GuidePage />} />
            <Route caseSensitive path="/privacy" element={<PrivacyNoticePage />} />
            <Route
              caseSensitive
              path="/login"
              element={<LoginPage search={search} onSessionChange={session.refresh} />}
            />
            <Route
              caseSensitive
              path="/login/finish"
              element={<FinishLoginPage hash={hash} onSessionChange={session.refresh} />}
            />
            <Route caseSensitive path="/children" element={<ChildrenPage />} />
            <Route caseSensitive path="/settings/privacy" element={<PrivacySettingsPage />} />
            <Route caseSensitive path="/settings/account" element={<AccountPage />} />
            <Route caseSensitive path="/saved" element={<SavedPdfsPage />} />
            <Route caseSensitive path="/" element={<EditorRoute />} />
            <Route caseSensitive path="/routines/new" element={<NewRoutineRedirect />} />
            <Route caseSensitive path="/routines/:routineId" element={<EditorRoute />} />
            <Route caseSensitive path="/children/:childId/start" element={<ChildStartRoute />} />
            <Route
              caseSensitive
              path="/children/:childId/routines"
              element={<RoutineListRoute />}
            />
            <Route caseSensitive path="/children/:childId/pdfs" element={<StoredPdfsRoute />} />
            <Route
              caseSensitive
              path="/children/:childId/routines/:routineId/history"
              element={<RoutineHistoryRoute />}
            />
            <Route path="*" element={<EditorRoute />} />
          </Routes>
        </div>
      </RoutineBarContext>
    </SessionContext>
  );
}

interface AppProps {
  /** Current path. */
  path?: string;
  /** Current query string (location.search). */
  search?: string;
  /** Current fragment (location.hash); carries the token of a mailed login link. */
  hash?: string;
}

/** AppRoutes in a memory router, for tests and server rendering. The browser uses BrowserRouter in main.tsx. */
export function App({ path = '/', search = '', hash = '' }: AppProps) {
  return (
    <MemoryRouter initialEntries={[path + search]}>
      <AppRoutes hash={hash} />
    </MemoryRouter>
  );
}
