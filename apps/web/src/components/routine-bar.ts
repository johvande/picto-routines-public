import { createContext } from 'react';

// The routine on screen, as the top bar shows it (design 6.1, 6.2): the child, the title, the
// title check and the save state. The routine editor sets it while a draft is on screen and
// clears it when it unmounts. Personal content: kept in React state only, never logged.

export interface RoutineBarInfo {
  /** The stored routine on screen; a new routine closes an open title field. */
  routineId: string;
  nickname: string;
  title: string;
  titleFlagged: boolean;
  save: 'idle' | 'saving' | 'saved';
  /** Stores a new title as the next version (issue #70). Absent: the title is not editable. */
  onRename?: (title: string) => void;
}

export interface RoutineBar {
  setRoutineBar: (info: RoutineBarInfo | undefined) => void;
}

/** Provided by AppRoutes (App.tsx), around the top bar and the screens. */
export const RoutineBarContext = createContext<RoutineBar>({ setRoutineBar: () => undefined });
