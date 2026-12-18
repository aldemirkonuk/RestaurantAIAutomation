import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// r115 menu-r115-1. Two open PRs each added the same `optionsWords`/`PrintedOption` imports to
// MenuGuestView.tsx; merged, the file said each name twice (TS2300 x4) and the build broke. A merge
// of menu stacks keeps both sides' lines, so this reads every menu page file for a local name that
// is imported more than once, which is the error tsc would raise on the merged tree.
const here = dirname(fileURLToPath(import.meta.url));

function duplicateImports(source: string): string[] {
  const file = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const seen = new Map<string, number>();
  for (const st of file.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const { name, namedBindings } = st.importClause;
    const names: string[] = [];
    if (name) names.push(name.text);
    if (namedBindings && ts.isNamespaceImport(namedBindings)) names.push(namedBindings.name.text);
    if (namedBindings && ts.isNamedImports(namedBindings)) for (const el of namedBindings.elements) names.push(el.name.text);
    for (const n of names) seen.set(n, (seen.get(n) ?? 0) + 1);
  }
  return [...seen].filter(([, count]) => count > 1).map(([n]) => n);
}

describe('menu page files import a name once (merged stacks, r115)', () => {
  it('finds a name imported twice, whichever line it came from', () => {
    const merged = [
      "import { optionsBeside } from './printed-options-words';",
      "import { optionsWords } from './printed-options-words';",
      "import { optionsWords } from './printed-options-words';",
      "import type { PrintedOption } from '../api';",
      "import type { PrintedOption } from '../api';",
    ].join('\n');
    expect(duplicateImports(merged)).toEqual(['optionsWords', 'PrintedOption']);
    expect(duplicateImports("import a, { b as c } from 'x';\nimport * as d from 'y';")).toEqual([]);
  });

  it('has no duplicate import in any menu page file', () => {
    const files = readdirSync(here).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));
    expect(files.length).toBeGreaterThan(10);
    const found = files.map((f) => ({ f, dup: duplicateImports(readFileSync(join(here, f), 'utf8')) })).filter((x) => x.dup.length > 0);
    expect(found).toEqual([]);
  });
});
