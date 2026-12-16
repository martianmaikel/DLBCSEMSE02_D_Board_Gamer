/**
 * Tiny publish/subscribe channel: after a successful change the controller announces what
 * changed, and every mounted hook that shows such data reloads itself.
 */
export type ChangeTopic = 'groups' | 'members' | 'rotation' | 'sessions';

type Listener = () => void;

const listeners = new Map<ChangeTopic, Set<Listener>>();

/** Returns the unsubscribe function. */
export function subscribeToChanges(topics: readonly ChangeTopic[], listener: Listener): () => void {
  for (const topic of topics) {
    let set = listeners.get(topic);
    if (!set) {
      set = new Set();
      listeners.set(topic, set);
    }
    set.add(listener);
  }

  return () => {
    for (const topic of topics) {
      listeners.get(topic)?.delete(listener);
    }
  };
}

/** Calls every listener once, even if it subscribed to several of the topics. */
export function notifyChanged(...topics: ChangeTopic[]): void {
  const affected = new Set<Listener>();
  for (const topic of topics) {
    listeners.get(topic)?.forEach((listener) => affected.add(listener));
  }
  affected.forEach((listener) => listener());
}
