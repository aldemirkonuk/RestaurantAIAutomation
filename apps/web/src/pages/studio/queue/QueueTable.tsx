import { useReflow } from '../../../lib/mudavym/pageMotion'
import { QueueRow, QueueItem } from './QueueRow'

const THEAD_COLS = ['Wine', 'Field', 'Change', 'Actor', 'Reason', 'Citation', 'Submitted', 'Actions']

interface QueueTableProps {
  items: QueueItem[]
  onDecide: (id: string, decision: 'approved' | 'rejected', note?: string) => Promise<unknown>
}

export function QueueTable({ items, onDecide }: QueueTableProps) {
  // A decided row leaves; the ones under it travel up instead of jumping.
  const rows = useReflow<HTMLTableSectionElement>(items.map((i) => i.id).join())
  return (
    <div className="rounded-xl border border-slate-200 shadow-xs bg-white overflow-x-auto">
      <table role="table" className="studio-rows w-full border-collapse">
        <thead className="bg-[#F1F3F5]">
          <tr>
            {THEAD_COLS.map((col) => (
              <th key={col} className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600 text-left">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={rows}>
          {items.map((item) => (
            <QueueRow key={item.id} item={item} onDecide={onDecide} />
          ))}
        </tbody>
      </table>
    </div>
  )
}
