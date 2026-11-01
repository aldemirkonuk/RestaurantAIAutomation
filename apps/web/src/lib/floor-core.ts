/**
 * The web app's door to @wineops/floor-core, the Floor Checker's pure logic
 * (plan `08-softwares/floor-checker.md` §2 PR2; this file lands with PR2c,
 * feat/web-build-watches-floor-core).
 *
 * Only its test imports this module so far. It is here so that one non-test
 * web source file imports the package by name:
 * `scripts/check_web_deployed_sha.py --check-paths` starts only from
 * non-test files, and through this import it follows apps/web into
 * packages/floor-core on the real tree. The
 * WEB-CHECK-PATHS-FOLLOWS-FLOOR-CORE claim runs that check with
 * packages/floor-core taken out of the watched lists and requires it to
 * fail on an apps/web file's import of the package (today, only this one).
 */
export * from '@wineops/floor-core'
