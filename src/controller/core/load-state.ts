import type { ControllerError, LoadState } from './types';

export type LoadEvent<T> =
  { type: 'start' } | { type: 'success'; data: T } | { type: 'failure'; error: ControllerError };

export const initialLoadState: LoadState<never> = { status: 'loading' };

/**
 * State machine behind every reading hook.
 * - 'loading' only on the first load or after an error.
 * - A reload keeps the shown data and sets refreshing.
 * - A failed reload shows the error, so stale data never looks current.
 */
export function loadReducer<T>(state: LoadState<T>, event: LoadEvent<T>): LoadState<T> {
  switch (event.type) {
    case 'start':
      return state.status === 'ready'
        ? { status: 'ready', data: state.data, refreshing: true }
        : { status: 'loading' };
    case 'success':
      return { status: 'ready', data: event.data, refreshing: false };
    case 'failure':
      return { status: 'error', error: event.error };
  }
}
