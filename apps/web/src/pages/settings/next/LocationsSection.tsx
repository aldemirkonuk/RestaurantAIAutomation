/**
 * Locations & chains — the branches on this account and how they group.
 *
 * BOTH DATES ARE REAL NOW (audit BLOCKERs 2 and 3)
 * -----------------------------------------------
 * The first pass printed "the chains table records no last-changed date" and
 * "the branch record carries no last-changed date". Neither was true of the
 * database; both were true only of the wire, and a page cannot show a date it
 * was never handed. The gateway now hands them over:
 *
 *   chains   `organizations.service.ts` — `getChainsForUser` selects
 *            `updated_at`, and `renameChain` STAMPS it, because
 *            `restaurant_chains` has no `BEFORE UPDATE` trigger and the column
 *            would otherwise have held the creation time for ever. Returning it
 *            without that stamp would have been worse than the em dash: a
 *            creation date printed under the word "changed".
 *   branches `getBranchesForUser` selects `updated_at` on all three paths
 *            (organisation, legacy access, single-restaurant fallback).
 *            `restaurants.updated_at` is maintained by
 *            `update_restaurants_updated_at BEFORE UPDATE`
 *            (baseline_from_production.sql:12300), so it is a genuine
 *            last-changed date rather than a disguised creation date.
 *
 * The branch list is the session's, so a branch cached by a browser that has not
 * re-fetched since the gateway change arrives without the field. That case gets
 * an em dash naming itself, never a substituted date.
 */

import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AddLocationDialog } from '@/components/locations/AddLocationDialog';
import { CreateChainDialog } from '@/components/locations/CreateChainDialog';
import { AssignToChainDialog } from '@/components/locations/AssignToChainDialog';
import { EditLocationChainDialog } from '@/components/locations/EditLocationChainDialog';
import type { RestaurantBranch } from '@/contexts/AuthContext';
import { About, Action, Micro, Note, Register, Row } from './SectionKit';
import { EM } from './st-format';
import { branchUpdatedAt, type SettingsNextData } from './useSettingsNextData';

const NO_BRANCH_DATE =
  'this branch reached your session without one — reload to fetch it again';

export function LocationsSection({ data }: { data: SettingsNextData }) {
  const { chains, locations, restaurantId, isOwner, refreshBranches } = data;
  // The branch switcher's "add" link lands here (`&action=add`).
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(params.get('action') === 'add');
  const [creatingChain, setCreatingChain] = useState(false);
  const [assigning, setAssigning] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<RestaurantBranch | null>(null);
  const addAnchor = useRef<HTMLButtonElement>(null);

  const standalone = locations.filter((b) => !b.chain_id);
  const asLite = (b: RestaurantBranch) => ({ id: b.id, name: b.name, city: b.city ?? null });

  return (
    <>

      <div className="st-acts">
        <button ref={addAnchor} type="button" onClick={() => setAdding(true)} className="hl-btn" data-tone="main">
          Add a location
        </button>
        {isOwner && <Action onClick={() => setCreatingChain(true)}>Create a chain</Action>}
      </div>

      <Register remote={chains} name="the chain register" rows={1} rowHeight={93}
        deniedNote="Chains were not opened for your role — an owner keeps them. The branches below are still yours.">
        {(rows) => (
          <>
            {rows.length === 0 && <Note role="status">No chain exists. Every branch below stands on its own.</Note>}
            {rows.map((c) => {
              const count = locations.filter((b) => b.chain_id === c.id).length;
              return (
                <Row
                  key={c.id}
                  label={c.name}
                  say={count === 1 ? '1 branch in this chain.' : `${count} branches in this chain.`}
                  provenance={{
                    kept: 'restaurant',
                    when: c.updated_at ?? null,
                    whenUnknown: 'the gateway returned no date for this chain',
                  }}
                  control={isOwner ? <Action onClick={() => setAssigning({ id: c.id, name: c.name })}>Assign a branch</Action> : undefined}
                />
              );
            })}
          </>
        )}
      </Register>

      <Micro tone="seal">Branches · {locations.length}</Micro>
      {locations.length === 0 && <Note role="status">Your session carries no branches.</Note>}
      {locations.map((b) => (
        <Row
          key={b.id}
          label={b.name}
          say={
            <>
              {b.city ?? <span>{EM} no city on the record</span>}
              <span aria-hidden> · </span>
              {b.chain_name ? `in ${b.chain_name}` : 'standalone'}
              {b.id === restaurantId ? ' · the branch you are working in now' : ''}
            </>
          }
          provenance={{ kept: 'restaurant', when: branchUpdatedAt(b), whenUnknown: NO_BRANCH_DATE }}
          control={<Action onClick={() => setEditing(b)}>Edit</Action>}
        />
      ))}

      <About label="About these dates">
        <p>
          A branch’s date moves for <em>any</em> change to it — a rename, a city, a chain assignment, and also a new
          calendar feed token, which is a column on the same row. It says when the row was last written, not what was
          written. Of the edits made here, only an owner’s change to the state or country is recorded with a name, in
          the settings log; nothing records who renamed a branch, moved its city or changed its chain.
        </p>
        <p>
          The branches come from your own session, the same list the header switches between. Chains are read separately,
          and only an owner may create or rename one.
        </p>
      </About>

      <AddLocationDialog
        open={adding}
        onClose={() => setAdding(false)}
        anchorRef={addAnchor}
        onLocationAdded={async () => { await refreshBranches(); setAdding(false); }}
      />
      <CreateChainDialog
        open={creatingChain}
        onClose={() => setCreatingChain(false)}
        onCreated={() => { chains.reload(); void refreshBranches(); }}
        standaloneLocations={standalone.map(asLite)}
      />
      {assigning && (
        <AssignToChainDialog
          open
          chainId={assigning.id}
          chainName={assigning.name}
          standaloneLocations={standalone.map(asLite)}
          onClose={() => setAssigning(null)}
          onSaved={async () => { await refreshBranches(); setAssigning(null); }}
          onCreateNew={() => { setAssigning(null); setAdding(true); }}
        />
      )}
      {editing && (
        <EditLocationChainDialog
          open
          branch={editing}
          chains={(chains.data ?? []).map((c) => ({ ...c, locationCount: locations.filter((b) => b.chain_id === c.id).length }))}
          onClose={() => setEditing(null)}
          onSaved={async () => { await refreshBranches(); setEditing(null); }}
        />
      )}
    </>
  );
}

export default LocationsSection;
