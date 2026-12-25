/** One filter: its label over its choices. */
export const ANY = { value: 'all', label: 'Any' };

export default function Sift({ id, label, value, options, onChange }: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <span className="cl-sift">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="cl-field cl-focus" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </span>
  );
}
