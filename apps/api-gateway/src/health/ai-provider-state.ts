import { Logger } from "@nestjs/common";

/**
 * Whether the AI provider accepts this process's key, learned from the answers
 * to real calls. Production once ran for weeks on a refused key: every AI
 * feature degraded quietly and both health routes stayed green.
 *
 * Module state, not a Nest provider, so the shared model client and the
 * readiness route need no wiring between them. Per process: a fresh instance
 * says "not_called" until its first call. Never holds the key or the
 * provider's own message.
 */
export type AiProviderState =
  | "not_called"
  | "accepted"
  | "refused"
  | "not_configured";

export interface AiProviderReport {
  state: AiProviderState;
  /** When this state was first seen; null until the first call. */
  since: string | null;
  /** The refusing HTTP status, only while refused. */
  httpStatus: 401 | 403 | null;
}

const NOT_CALLED: AiProviderReport = {
  state: "not_called",
  since: null,
  httpStatus: null,
};

const logger = new Logger("AiProviderState");
let current: AiProviderReport = NOT_CALLED;

function move(state: AiProviderState, httpStatus: 401 | 403 | null): void {
  if (current.state === state && current.httpStatus === httpStatus) return;
  const since =
    current.state === state && current.since
      ? current.since
      : new Date().toISOString();
  current = { state, since, httpStatus };
  if (state === "refused") {
    logger.error(
      `The AI provider refused this deployment's key (${httpStatus}). Every AI feature is off until the key is replaced.`,
    );
  } else if (state === "not_configured") {
    logger.error("No AI provider key is configured. Every AI feature is off.");
  } else {
    logger.log("The AI provider accepts this deployment's key.");
  }
}

/**
 * Record the HTTP status of one provider answer. Only 401/403 refuse the key
 * and only a 2xx proves it: a 429, a 5xx or a 400 says nothing either way, so
 * the last known state stands.
 */
export function noteAiProviderStatus(status: number): void {
  if (status === 401 || status === 403) move("refused", status);
  else if (status >= 200 && status < 300) move("accepted", null);
}

/** A call was wanted and there was no key to make it with. */
export function noteAiProviderNotConfigured(): void {
  move("not_configured", null);
}

export function aiProviderReport(): AiProviderReport {
  return { ...current };
}

/** For specs: module state would otherwise leak between cases. */
export function resetAiProviderState(): void {
  current = NOT_CALLED;
}
