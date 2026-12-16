import { notifyChanged, subscribeToChanges } from './changes';

describe('change notifications', () => {
  it('calls listeners of the changed topic only', () => {
    const groups = jest.fn();
    const sessions = jest.fn();
    const stopGroups = subscribeToChanges(['groups'], groups);
    const stopSessions = subscribeToChanges(['sessions'], sessions);

    notifyChanged('groups');

    expect(groups).toHaveBeenCalledTimes(1);
    expect(sessions).not.toHaveBeenCalled();
    stopGroups();
    stopSessions();
  });

  it('calls a listener once even if several of its topics changed', () => {
    const listener = jest.fn();
    const stop = subscribeToChanges(['groups', 'members'], listener);

    notifyChanged('groups', 'members');

    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops calling after unsubscribe', () => {
    const listener = jest.fn();
    const stop = subscribeToChanges(['rotation'], listener);

    stop();
    notifyChanged('rotation');

    expect(listener).not.toHaveBeenCalled();
  });
});
