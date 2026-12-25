/** The room of the rows that are not drawn (useNearRows), inside a table. */
export function GapRow({ height, cols }: { height: number; cols: number }) {
  return (
    <tr className="cl-gap" aria-hidden="true">
      <td colSpan={cols} style={{ height }} />
    </tr>
  );
}
