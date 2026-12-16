import { Logger } from "@nestjs/common";

/**
 * "A person just connected an account", for the parts of the gateway that act
 * on it at once (the house mailbox's Gmail watch).
 *
 * Kept per process, not on IntegrationsOauthService: that class is provided
 * more than once (IntegrationsModule, CommunicationsModule), so a listener held
 * on one instance would never hear the callback another instance completed.
 */
export interface StoredConnection {
  userId: string;
  integrationId: string;
}
type Listener = (stored: StoredConnection) => Promise<void>;

const logger = new Logger("ConnectionStored");
const listeners = new Set<Listener>();

/** Returns the way to stop listening. */
export function onConnectionStored(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Never awaited and never throws: the connection is stored whatever a listener does. */
export function connectionStored(stored: StoredConnection): void {
  for (const listener of listeners) {
    void Promise.resolve()
      .then(() => listener(stored))
      .catch((err) => logger.error(`after ${stored.integrationId} was connected: ${err instanceof Error ? err.message : String(err)}`));
  }
}
