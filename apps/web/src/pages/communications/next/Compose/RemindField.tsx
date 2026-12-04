/**
 * "Remind me if silent" (r112 mail-gap g3), chosen before Send. Three times on
 * the house's clock, by key: the server reads the key in the house's zone and
 * counts from the day the letter LEAVES, so a letter set for Monday and "in 2
 * days" is due Wednesday. Owners and managers only, like "Send at…".
 *
 * Motion (MOTIONS.md, ADR 0112): none. A native select, so the platform draws
 * its own list; nothing here enters, leaves or moves.
 */
export type RemindChoice = 'in_2_days_0900' | 'monday_0900' | 'in_a_week_0900';

export const REMIND_LABELS: ReadonlyArray<{ choice: RemindChoice; label: string }> = [
  { choice: 'in_2_days_0900', label: 'In 2 days, 09:00 house time' },
  { choice: 'monday_0900', label: 'Monday, 09:00 house time' },
  { choice: 'in_a_week_0900', label: 'In a week, 09:00 house time' },
];

export function RemindField({
  value,
  disabled,
  onChange,
}: {
  value: RemindChoice | null;
  disabled: boolean;
  onChange: (v: RemindChoice | null) => void;
}) {
  return (
    <label
      className="inline-flex items-center gap-1.5"
      style={{ fontSize: 12.5, color: 'var(--ink-2, #4F473C)', minHeight: 36 }}
    >
      Remind me if no answer
      <select
        data-testid="letter-remind"
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => onChange((e.target.value || null) as RemindChoice | null)}
        style={{
          fontSize: 12.5,
          minHeight: 32,
          padding: '4px 8px',
          borderRadius: 8,
          border: '1px solid var(--paper-2, #EAE4D8)',
          background: 'var(--paper-0, #FAF7F1)',
          color: 'var(--ink-1, #2A251E)',
        }}
      >
        <option value="">No</option>
        {REMIND_LABELS.map((o) => (
          <option key={o.choice} value={o.choice}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
