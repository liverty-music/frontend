// What `bun test` needs that Vite gives Vitest (bunfig.toml preloads this file
// before test/setup.ts). The unit specs run under both runners: `bun run test`
// and the commit hook use Bun; CI's `make test` uses Vitest, because only
// Vitest reports the branch coverage `vitest.config.ts` enforces. The hooks
// are in scripts/bun-plugins.ts, which the Bun build shares; the specs have no
// use for a stylesheet, as under Vitest's `css: { include: [/\.css\?raw$/] }`.
import { plugin } from 'bun'
import { viteEquivalents } from '../../scripts/bun-plugins'

plugin(viteEquivalents({ stylesheets: 'stub' }))
