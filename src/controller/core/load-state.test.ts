import { initialLoadState, loadReducer } from './load-state';
import type { LoadState } from './types';

describe('loadReducer', () => {
  const ready: LoadState<number> = { status: 'ready', data: 1, refreshing: false };

  it('starts in loading', () => {
    expect(initialLoadState).toEqual({ status: 'loading' });
  });

  it('shows the data after the first load', () => {
    expect(loadReducer<number>(initialLoadState, { type: 'success', data: 1 })).toEqual(ready);
  });

  it('keeps the data visible while reloading', () => {
    expect(loadReducer(ready, { type: 'start' })).toEqual({
      status: 'ready',
      data: 1,
      refreshing: true,
    });
  });

  it('replaces the data after a reload', () => {
    const refreshing = loadReducer(ready, { type: 'start' });
    expect(loadReducer(refreshing, { type: 'success', data: 2 })).toEqual({
      status: 'ready',
      data: 2,
      refreshing: false,
    });
  });

  it('shows the error when a reload fails', () => {
    const refreshing = loadReducer(ready, { type: 'start' });
    expect(loadReducer(refreshing, { type: 'failure', error: { code: 'network' } })).toEqual({
      status: 'error',
      error: { code: 'network' },
    });
  });

  it('goes back to loading when retrying after an error', () => {
    const failed: LoadState<number> = { status: 'error', error: { code: 'network' } };
    expect(loadReducer(failed, { type: 'start' })).toEqual({ status: 'loading' });
  });
});
