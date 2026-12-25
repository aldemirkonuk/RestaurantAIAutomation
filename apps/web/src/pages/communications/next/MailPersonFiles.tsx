/**
 * "Files" on a Mail person page (r113 mail-gap g2): every file this person's
 * letters carried, newest first, 50 a page (GET /mail/person/files). Each row
 * is the letter's own file row (FileRow: name, kind, size, the retention
 * rule's words for a removed file, Open), plus who sent it, the letter's day in
 * the house's time zone, and a way to its thread.
 *
 * Opening a file is the letter's own Open: a picture or a PDF opens in the
 * preview sheet (r113 g6), with previous / next across the files shown here;
 * anything else opens in a new tab through GET /mail/attachments/:id/link,
 * whose 410 words say a removed file was removed.
 *
 * Motion: none of its own. The view is chosen by a tap and swaps at once
 * (ADR 0112: no slide between views); rows that arrive replace "Reading the
 * files…" in place and only grow the page downward.
 *
 * Rejected (session's call): a house-wide Files tab (the ask is "their files");
 * offset paging (a file arriving between two pages would repeat or hide a row).
 */
import { useState } from 'react';
import { failedReadWords } from './cm-format';
import { FilePreviewSheet, mayPreview } from './FilePreview';
import { FileRow } from './LetterFiles';
import { houseDay } from './MailPersonCard';
import { useMailPersonFiles, type MailPersonFile } from './useMailData';
import { PressAct } from '@/pages/receiving/next/PressAct';

const QUIET = { margin: 0, fontSize: 13, color: 'var(--ink-4, #665D50)' } as const;
const SAID = { margin: 0, fontSize: 13, color: 'var(--ink-2, #4F473C)' } as const;
const LINK = {
  background: 'none',
  border: 0,
  padding: 0,
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--seal-deep, #14515C)',
} as const;

function whoSent(f: MailPersonFile, name: string | null): string {
  return f.letter.direction === 'outbound' ? 'The house sent it' : `${name ?? 'They'} sent it`;
}

export function PersonFiles({
  withKey,
  name,
  onOpenThread,
}: {
  withKey: string;
  /** The person's name as the h2 says it; null when the book has none. */
  name: string | null;
  onOpenThread: (threadKey: string) => void;
}) {
  const q = useMailPersonFiles(withKey);
  const [shown, setShown] = useState<number | null>(null);
  const pages = q.data?.pages ?? [];
  const files = pages.flatMap((p) => p.files);
  const zone = pages[0]?.zone ?? null;
  const showable = files.filter(mayPreview);

  if (!q.data) {
    return q.isError ? (
      <p role="alert" data-testid="person-files-unread" style={SAID}>
        Their files could not be read ({failedReadWords(q.error)}). That does not mean there are none.{' '}
        <button type="button" onClick={() => void q.refetch()} style={LINK}>
          Read again
        </button>
      </p>
    ) : (
      <p style={QUIET}>Reading the files…</p>
    );
  }
  if (files.length === 0) {
    return (
      <p data-testid="person-files-none" style={SAID}>
        No letter with them has carried a file.
      </p>
    );
  }
  return (
    <>
      <ul
        data-testid="person-files"
        aria-label="Their files"
        className="grid gap-2"
        style={{ listStyle: 'none', margin: 0, padding: '8px 0 0', borderTop: '1px solid var(--paper-2, #EAE4D8)' }}
      >
        {files.map((f) => {
          const day = houseDay(f.letter.at ?? f.at, zone);
          const key = f.letter.threadKey;
          return (
            <FileRow key={f.id} f={f} onPreview={mayPreview(f) ? () => setShown(showable.indexOf(f)) : undefined}>
              <span data-testid="person-file-letter" className="flex flex-wrap items-baseline gap-x-2" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                <span>
                  {whoSent(f, name)},{' '}
                  <time dateTime={f.letter.at ?? f.at ?? undefined} title={day.title}>
                    {day.text}
                  </time>
                </span>
                {key && (
                  <button type="button" data-testid="person-file-thread" onClick={() => onOpenThread(key)} aria-label={`Open the thread ${f.filename} came with`} style={LINK}>
                    Open its thread
                  </button>
                )}
              </span>
            </FileRow>
          );
        })}
      </ul>
      {q.hasNextPage && (
        <PressAct doneLabel=""  onAct={() => q.fetchNextPage({ throwOnError: true })} disabled={q.isFetchingNextPage} style={{ ...LINK, fontSize: 13, justifySelf: 'start' }}>
          Show older files
        </PressAct>
      )}
      {q.isFetchNextPageError && (
        <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
          The older files could not be read ({failedReadWords(q.error)}).
        </p>
      )}
      <FilePreviewSheet files={showable} index={shown} onIndex={setShown} onClose={() => setShown(null)} />
    </>
  );
}
