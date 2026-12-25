/** The gateway's own matcher, loaded from its source: the loop grades what the gateway runs. */
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const gateway = createRequire(join(ROOT, 'apps/api-gateway/package.json'))
gateway('ts-node').register({ transpileOnly: true, cwd: join(ROOT, 'apps/api-gateway'), compilerOptions: { module: 'commonjs', moduleResolution: 'node' } })
const { matchRequest } = gateway('./src/ask-ai/capabilities/request-matcher.ts')
const { fold, takeWhen, tokenize } = gateway('./src/ask-ai/capabilities/request-text.ts')
const { content } = gateway('./src/ask-ai/capabilities/request-matcher.ts')
const { CAPABILITIES, phrasesOf, capabilityById } = gateway('./src/ask-ai/capabilities/capability-catalogue.ts')
export const catalogue = { CAPABILITIES, phrasesOf, capabilityById }

export const TODAY = '2026-12-25'
export const matchWith = (learned) => (task) => matchRequest({ text: task.text, role: task.role, today: TODAY }, learned)
/** The words that carry the request: no politeness, no "show me", no date. */
export const carrying = (text) => content(takeWhen(tokenize(text), TODAY).rest)
export { fold }
