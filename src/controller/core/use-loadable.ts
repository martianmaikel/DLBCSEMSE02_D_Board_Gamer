import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

import { subscribeToChanges, type ChangeTopic } from './changes';
import { toControllerError } from './errors';
import { initialLoadState, loadReducer, type LoadEvent } from './load-state';
import type { Loadable, LoadState } from './types';

/**
 * Thin React shell around a load function.
 * @param load reads the data; may throw, errors become LoadState 'error'
 * @param key  changes whenever the arguments of load change, e.g. the group ID
 * @param topics reload automatically after changes to these topics
 */
export function useLoadable<T>(
  load: () => Promise<T>,
  key: string,
  topics: readonly ChangeTopic[],
): Loadable<T> {
  const [state, dispatch] = useReducer(
    loadReducer as (state: LoadState<T>, event: LoadEvent<T>) => LoadState<T>,
    initialLoadState,
  );
  const latestLoad = useRef(load);
  const latestRequest = useRef(0);

  useEffect(() => {
    latestLoad.current = load;
  });

  const reload = useCallback(() => {
    const request = ++latestRequest.current;
    dispatch({ type: 'start' });
    latestLoad.current().then(
      (data) => {
        if (request === latestRequest.current) {
          dispatch({ type: 'success', data });
        }
      },
      (cause: unknown) => {
        if (request === latestRequest.current) {
          dispatch({ type: 'failure', error: toControllerError(cause) });
        }
      },
    );
  }, []);

  useEffect(() => {
    reload();
  }, [key, reload]);

  const topicsKey = topics.join(',');
  useEffect(
    () =>
      subscribeToChanges(topicsKey === '' ? [] : (topicsKey.split(',') as ChangeTopic[]), reload),
    [topicsKey, reload],
  );

  // Ignore answers that arrive after unmount.
  useEffect(
    () => () => {
      latestRequest.current += 1;
    },
    [],
  );

  return useMemo(() => ({ ...state, reload }), [state, reload]);
}
