/**
 * A paper kept but not read, and the way to have it read.
 *
 * The gateway stores a paper it could not read (the reader was off, the model
 * was busy) with nothing on it but the file. `POST …/:id/read-again` reads that
 * same file once more. It writes the paper's lines and nothing else: no stock,
 * no cost, no order. A person still confirms the paper afterwards.
 */

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiClient } from '../../../services/api/client';
import type { DeskUploadReply, ProcurementDocument } from '../../../services/api/documents';
import { sentence, serverMessage } from './rc2-format';

/** `POST /procurement/documents/:id/read-again` answers like an upload does. */
export type ReadAgainReply = Pick<DeskUploadReply, 'documentId' | 'duplicate' | 'duplicateOf'>;

export async function readAgain(documentId: string): Promise<ReadAgainReply> {
  // As long as an upload's read: the gateway allows the model 120 s.
  const { data } = await apiClient.post(`/procurement/documents/${documentId}/read-again`, {}, { timeout: 150_000 });
  return data;
}

/** The gateway's own test (`isUnread`, document-intake.service.ts). A confidence nobody recorded is not a zero. */
export function isUnreadPaper(
  d: Pick<ProcurementDocument, 'doc_type' | 'status' | 'extraction_confidence'>,
): boolean {
  return (
    d.doc_type === 'unknown' &&
    (d.status === 'needs_review' || d.status === 'received') &&
    d.extraction_confidence != null &&
    Number(d.extraction_confidence) === 0
  );
}

export type ReadAgainState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; words: string }
  | { kind: 'refused'; words: string };

export function useReadAgain(documentId: string): { state: ReadAgainState; read: () => void } {
  const qc = useQueryClient();
  const [state, setState] = useState<ReadAgainState>({ kind: 'idle' });
  const read = async () => {
    if (state.kind === 'busy') return;
    setState({ kind: 'busy' });
    try {
      const r = await readAgain(documentId);
      setState({
        kind: 'done',
        words: r.duplicateOf ? `It is read now. ${sentence(r.duplicateOf.reason)}` : 'It is read now. Check it against the paper.',
      });
    } catch (e) {
      setState({ kind: 'refused', words: sentence(serverMessage(e, 'The paper was not read again.')) });
    }
    // After a refusal too: somebody else may have read it, or the answer was lost after the read.
    for (const k of ['receipts-next', 'canonical-document', 'canonical-document-mappings']) {
      void qc.invalidateQueries({ queryKey: [k] });
    }
  };
  return { state, read: () => void read() };
}

/** The button and what came of pressing it. `name` tells one row's button from another's. */
export function ReadAgain({ documentId, name, unread }: { documentId: string; name?: string; unread: boolean }) {
  const { state, read } = useReadAgain(documentId);
  const busy = state.kind === 'busy';
  if (!unread && state.kind === 'idle') return null;
  return (
    <span className="rc-again">
      {(state.kind === 'done' || state.kind === 'refused') && (
        <span role={state.kind === 'refused' ? 'alert' : 'status'}>{state.words}</span>
      )}
      {(unread || busy) && state.kind !== 'done' && (
        <button
          type="button"
          className="bk-link"
          aria-busy={busy || undefined}
          disabled={busy}
          aria-label={name ? `${busy ? 'Reading' : 'Read again'}: ${name}` : undefined}
          onClick={read}
        >
          {busy ? 'Reading…' : 'Read again'}
        </button>
      )}
    </span>
  );
}
