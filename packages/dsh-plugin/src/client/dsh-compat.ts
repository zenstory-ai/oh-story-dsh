/** Browser-side host differences between the declared DSH lines (`dsh-hosts.json`). */

/** The Session snapshot's queue fields, of which each line has one. */
interface SessionQueueFields {
  /** DSH 0.4.1: queued inputs, without those already echoed into the transcript. */
  readonly inbox?: { readonly queue: readonly unknown[] };
  /** DSH 0.4.0: inputs whose prompt RPC is in flight. Remove when 0.4.0 is no longer supported. */
  readonly pendingSubmissions?: readonly { readonly requestId: string; readonly placement: string }[];
}

export function sessionQueue(session: SessionQueueFields): readonly unknown[] | undefined {
  return session.inbox?.queue;
}

export function sessionPendingSubmissions(session: SessionQueueFields): SessionQueueFields["pendingSubmissions"] {
  return session.pendingSubmissions;
}
