/**
 * The house's file drop zone (r58, N-14): a 180 px ruled box instead of the
 * browser's "Choose File / No file chosen". Four states:
 *
 *   idle      a dashed 1.5 px hairline, a page-turn icon, "Drop a menu, a
 *             photo, or a PDF" and a "Choose a file" link
 *   dragging  a file is held over the box: the seal edge, a tint, and the
 *             box breathes (scale 1.01, 1.6 s)
 *   held      the file's thumbnail, name and size; "Change" and "Clear"
 *   reading   the thumbnail settles to a reading state with a three-dot pulse;
 *             once the server says its page count (r113 menu-g6) the dots
 *             stop and "Read pages 1-12 of 40" rides a 3 px determinate bar
 *
 * On a touch device the camera is the first thing offered: a full-width 56 px
 * primary button, and photos taken add to the pages already held.
 *
 * Paste (r115 menu-r115-g4, opt-in by `pasteTarget`): a screenshot or a copied page pasted while
 * the target is not a text field is held as the next page, like a camera shot. It takes images
 * and PDFs only and names them "Pasted page N". The existing shape and size refusals apply.
 * No motion of its own (the page strip's rise stays). Without the prop nothing listens.
 *
 * The box holds files and tells its host; it reads nothing and decides
 * nothing. The real `<input type="file">` stays in the tree (visually hidden,
 * still labelled), so assistive technology and the browser's own picker work
 * exactly as before.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyArt } from './emptyArt';
import { DropZonePages, type Turn } from './DropZonePages';
import { PageQualityHint } from './PageQualityHint';
import { usePageQuality } from './usePageQuality';
import { formatBytes } from '../../lib/uploadAccept';
import { isPhoto } from '../../lib/menuPhotos';
import { imagePreviewUrl } from '../../lib/imagePreviewUrl';
import './drop-zone.css';

export interface DropZoneProps {
  files: File[];
  /** `replace` for a picked or dropped set; `add` for a photo taken beside the others. */
  onFiles: (files: File[], mode: 'replace' | 'add') => void;
  onClear?: () => void;
  /** The host is reading what is held. */
  reading?: boolean;
  /**
   * Where the read stands. `sending` shows the upload bar (`sent`, 0 to 1);
   * `kept` is the file held by the server, which is reading it: the only stage
   * with the dots, because the gateway reports only reading, done or failed.
   * `reading` (the default) is a host that has no stages.
   */
  stage?: 'sending' | 'kept' | 'reading';
  sent?: number;
  /**
   * The pages the server has read, once it knows the count (r113 menu-g6):
   * the `kept` stage then says them over a determinate bar instead of the
   * dots. Null or absent (the count is unknown): the dots, and no bar.
   */
  pages?: { done: number; total: number } | null;
  accept: string;
  multiple?: boolean;
  /** The accessible name of the file input. */
  inputLabel: string;
  prompt?: string;
  hint?: string;
  disabled?: boolean;
  /** A page's quarter turns, by its index, drawn on the thumbnail and applied when the pages are sent. */
  turns?: Record<number, Turn>;
  onTurn?: (index: number, turn: Turn) => void;
  /**
   * Opt in to paste (r115 menu-r115-g4): `document` listens anywhere on the page, `zone` only
   * inside this box. Left out, the box listens to nothing. A paste into a text field, or one
   * with no file in it, is never taken.
   */
  pasteTarget?: 'document' | 'zone';
}

const PASTE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'application/pdf': 'pdf' };

/** The ext a pasted file keeps: from its type, since a pasted screenshot is named "image.png" or nothing. */
function pastedExt(file: File): string {
  return PASTE_EXT[file.type] ?? (file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

/** Is the paste going into something a person types in? Then it is theirs. */
function isEditable(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable) return true;
  return el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

/** The image and PDF files on the clipboard, in order. */
function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const fromItems = Array.from(data.items ?? [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null);
  const all = fromItems.length > 0 ? fromItems : Array.from(data.files ?? []);
  return all.filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf');
}

function useFinePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: fine)').matches
    : false;
}

/** "Read pages 1-12 of 40"; "Reading 40 pages" before the first chunk is done. */
export function pagesReadWords(done: number, total: number): string {
  if (done <= 0) return `Reading ${total} page${total === 1 ? '' : 's'}`;
  if (done === 1) return `Read page 1 of ${total}`;
  return `Read pages 1-${done} of ${total}`;
}

/** Is the primary pointer a finger? Read once and followed. */
export function useCoarsePointer(): boolean {
  const read = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  const [coarse, setCoarse] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(pointer: coarse)');
    const on = () => setCoarse(mql.matches);
    on();
    mql.addEventListener?.('change', on);
    return () => mql.removeEventListener?.('change', on);
  }, []);
  return coarse;
}

function Thumb({ file, turn = 0 }: { file: File; turn?: Turn }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const url = imagePreviewUrl(file);
    setSrc(url);
    return url ? () => URL.revokeObjectURL?.(url) : undefined;
  }, [file]);
  return src ? (
    <img className="mdv-drop__thumb" src={src} alt="" style={turn ? { transform: `rotate(${turn}deg)` } : undefined} />
  ) : (
    <span className="mdv-drop__thumb mdv-drop__thumb--doc" aria-hidden>
      {(file.name.split('.').pop() ?? '').slice(0, 4).toUpperCase()}
    </span>
  );
}

export function DropZone({
  files,
  onFiles,
  onClear,
  reading = false,
  stage = 'reading',
  sent = 0,
  pages = null,
  accept,
  multiple = false,
  inputLabel,
  prompt = 'Drop a menu, a photo, or a PDF',
  hint,
  disabled = false,
  turns,
  onTurn,
  pasteTarget,
}: DropZoneProps) {
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const coarse = useCoarsePointer();
  const quality = usePageQuality(files);
  const zoneRef = useRef<HTMLDivElement>(null);
  const [pasted, setPasted] = useState(0);
  const fine = useFinePointer();
  // The handler always sees the latest props; the listener is added once per target.
  const onPaste = useRef<(e: ClipboardEvent) => void>(() => {});
  onPaste.current = (e) => {
    if (disabled || reading || isEditable(e.target)) return;
    const taken = clipboardFiles(e.clipboardData);
    if (taken.length === 0) return;
    e.preventDefault();
    const named = taken.map((f, i) => new File([f], `Pasted page ${files.length + i + 1}.${pastedExt(f)}`, { type: f.type }));
    setPasted(named.length);
    onFiles(named, 'add');
  };
  useEffect(() => {
    if (!pasteTarget) return;
    const target: EventTarget | null = pasteTarget === 'document' ? document : zoneRef.current;
    if (!target) return;
    const on = (e: Event) => onPaste.current(e as ClipboardEvent);
    target.addEventListener('paste', on);
    return () => target.removeEventListener('paste', on);
  }, [pasteTarget]);

  const held = files.length > 0;
  // More pages only join photos: a PDF or sheet held makes any further file a dead end (uploadShapeOf refuses the pair).
  const morePages = multiple && files.every(isPhoto);
  const state = reading && held ? 'reading' : held ? 'held' : dragging ? 'dragging' : 'idle';
  const first = files[0];
  const size = useMemo(() => files.reduce((n, f) => n + f.size, 0), [files]);

  const openPicker = () => {
    if (!disabled) pickRef.current?.click();
  };

  return (
    <div className="mdv-dropwrap">
      {coarse && !held ? (
        <button
          type="button"
          className="mdv-btn mdv-btn--seal mdv-drop__camera"
          disabled={disabled}
          onClick={() => cameraRef.current?.click()}
        >
          Take a photo of the menu
        </button>
      ) : null}
      <input
        ref={pickRef}
        type="file"
        className="mdv-drop__input"
        multiple={multiple}
        accept={accept}
        aria-label={inputLabel}
        disabled={disabled}
        // The zone is the tab stop (role button, Enter and Space open the
        // picker). Left in the tab order, this 1 px input was a second,
        // invisible stop one Tab before the zone (walked 2026-11-18, r60).
        tabIndex={-1}
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          onFiles(picked, 'replace');
        }}
      />
      <input
        ref={addRef}
        type="file"
        className="mdv-drop__input"
        multiple
        accept="image/*"
        aria-label={`${inputLabel}: add pages`}
        disabled={disabled}
        tabIndex={-1}
        onChange={(e) => {
          const added = Array.from(e.target.files ?? []);
          if (added.length) onFiles(added, 'add');
          e.target.value = '';
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        className="mdv-drop__input"
        accept="image/*"
        capture="environment"
        aria-label={`${inputLabel}: take a photo`}
        disabled={disabled}
        tabIndex={-1}
        onChange={(e) => {
          const taken = Array.from(e.target.files ?? []);
          if (taken.length) onFiles(taken, 'add');
          e.target.value = '';
        }}
      />
      <div
        ref={zoneRef}
        className="mdv-drop"
        data-state={state}
        data-disabled={disabled ? 'true' : undefined}
        role="group"
        aria-label="Menu file"
        onDragEnter={(e) => {
          e.preventDefault();
          if (disabled) return;
          depth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => {
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          depth.current = 0;
          setDragging(false);
          if (disabled) return;
          const dropped = Array.from(e.dataTransfer?.files ?? []);
          if (dropped.length) onFiles(multiple ? dropped : dropped.slice(0, 1), 'replace');
        }}
      >
        {held && first ? (
          <div className="mdv-drop__held">
            <Thumb file={first} turn={files.length === 1 ? (turns?.[0] ?? 0) : 0} />
            <div className="mdv-drop__what">
              <span className="mdv-drop__name">
                {files.length > 1 ? `${files.length} pages` : first.name}
              </span>
              {reading ? (
                <span className="mdv-drop__reading" role="status">
                  <span className="mdv-drop__stage" key={stage} data-stage={stage}>
                    {stage === 'sending' ? (
                      <>
                        Sending
                        <span className="mdv-drop__bar" aria-hidden>
                          <i style={{ transform: `scaleX(${Math.min(1, Math.max(0, sent))})` }} />
                        </span>
                      </>
                    ) : stage === 'kept' && pages && pages.total >= 1 ? (
                      <>
                        {pagesReadWords(pages.done, pages.total)}
                        <span className="mdv-drop__bar mdv-drop__bar--pages" aria-hidden data-testid="drop-pages-bar">
                          <i style={{ transform: `scaleX(${Math.min(1, Math.max(0, pages.done / pages.total))})` }} />
                        </span>
                      </>
                    ) : (
                      <>
                        {stage === 'kept' ? 'Kept, reading' : 'Reading'}
                        <span className="mdv-drop__dots" aria-hidden>
                          <i />
                          <i />
                          <i />
                        </span>
                      </>
                    )}
                  </span>
                </span>
              ) : (
                <span className="mdv-drop__size">{formatBytes(size)}</span>
              )}
            </div>
            {!reading ? (
              <div className="mdv-drop__acts">
                {morePages && coarse ? (
                  <button
                    type="button"
                    className="mdv-btn mdv-drop__next"
                    disabled={disabled}
                    onClick={() => cameraRef.current?.click()}
                  >
                    Take the next page
                  </button>
                ) : null}
                {morePages && !coarse ? (
                  <button
                    type="button"
                    className="mdv-link"
                    onClick={() => addRef.current?.click()}
                    disabled={disabled}
                  >
                    Add pages
                  </button>
                ) : null}
                <button type="button" className="mdv-link" data-mdv-change onClick={openPicker} disabled={disabled}>
                  Change
                </button>
                {onClear ? (
                  <button type="button" className="mdv-link" onClick={onClear} disabled={disabled}>
                    Clear
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div
            className="mdv-drop__idle"
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled || undefined}
            onClick={openPicker}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openPicker();
              }
            }}
          >
            <EmptyArt name="menu" size={56} />
            <span className="mdv-drop__prompt">{dragging ? 'Let go to keep it' : prompt}</span>
            <span className="mdv-drop__hint">
              {hint ?? (pasteTarget && fine ? 'or choose a file, or paste a screenshot' : 'or choose a file')}
            </span>
          </div>
        )}
      </div>
      {pasteTarget ? (
        <p role="status" className="cl-said mdv-drop__pasted" data-testid="drop-pasted">
          {held && pasted > 0 ? `Pasted ${pasted} ${pasted === 1 ? 'page' : 'pages'}.` : ''}
        </p>
      ) : null}
      {files.length === 1 && first && !reading ? (
        <PageQualityHint
          wide
          quality={quality(first)}
          label="This photo"
          retakable={coarse}
          disabled={disabled}
          onRetake={(file) => onFiles([file], 'replace')}
        />
      ) : null}
      {files.length > 1 ? (
        <DropZonePages
          files={files}
          onFiles={onFiles}
          turns={turns}
          onTurn={onTurn}
          disabled={disabled || reading}
          quality={quality}
          retakable={coarse}
        />
      ) : null}
    </div>
  );
}

export default DropZone;
