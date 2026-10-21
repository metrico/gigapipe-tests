// TraceQL grid suite: every case in grid/traceql/cases.json must return the
// traces, spans and matched counts the oracle computes from the seed. Cases
// with `pushes` run between that many seed batches landing and the next push.
// Metrics cases run on the whole seed and must return the oracle's series.
// Autocomplete cases must suggest the keys or values of the oracle's result
// spans. Every seed step waits until the stored nested-set values of every
// landed span match the oracle's numbering.
const { _it, testID } = require('./common')
const seed = require('./grid/traceql/seed')
const oracle = require('./grid/traceql/oracle')
const { metrics } = require('./grid/traceql/metrics')
const { autocomplete } = require('./grid/traceql/autocomplete')
const { runs, metricsRuns, autocompleteRuns } = require('./grid/traceql/cases')
const { nestedSetDiff, fromResponse, diff, names, fromMetricsResponse, metricsDiff, fromAutocompleteResponse, autocompleteDiff } = require('./grid/traceql/compare')
const client = require('./grid/traceql/client')

// ROUNDS is the server's ancestry round limit, which the gigapipe Makefile
// sets for both the server and this suite: ancestry resolves up to 2^ROUNDS
// spans deep.
const ROUNDS = Number(process.env.GIGAPIPE_TRACEQL_ANCESTRY_ROUNDS)
if (!Number.isInteger(ROUNDS) || ROUNDS < 1) {
  throw new Error('grid traceql: set GIGAPIPE_TRACEQL_ANCESTRY_ROUNDS to the server\'s ancestry rounds')
}

const TEST_ID = `${testID}_grid_traceql`
const PREFIX = ('7ace' + BigInt(testID.substring(2)).toString(16)).padEnd(24, '0').substring(0, 24)
const SLOT = Number(BigInt(testID.substring(2)) % BigInt(seed.SLOTS))
const { from: FROM } = seed.window(Date.now(), SLOT)
const SPANS = oracle.dataset(FROM, PREFIX, TEST_ID)
const NAMES = names(seed.ids(PREFIX))
const BATCHES = seed.zipkinBatches(FROM, PREFIX, TEST_ID)
const RUNS = runs(FROM)
const METRICS = metricsRuns(FROM)
const AUTOCOMPLETE = autocompleteRuns(FROM)

const seeded = (pushes) => pushes === BATCHES.length ? 'grid traceql: seed' : `grid traceql: seed ${pushes} of ${BATCHES.length} pushes`

const check = async (run) => {
  const got = fromResponse(await client.search(run), NAMES)
  return diff(got, oracle.search(run.ast, SPANS, { ...run, rounds: ROUNDS }))
}

const checkMetrics = async (run) => {
  const got = fromMetricsResponse(await client.metrics(run), run.kind)
  return metricsDiff(got, metrics(run.ast, SPANS, { ...run, rounds: ROUNDS }), { kind: run.kind, step: run.step, from: FROM, names: NAMES })
}

const checkAutocomplete = async (run) => {
  const got = fromAutocompleteResponse(await client.autocomplete(run), run.tag === undefined)
  return autocompleteDiff(got, autocomplete(run.ast, SPANS, { ...run, rounds: ROUNDS }))
}

let prev
for (let pushes = 1; pushes <= BATCHES.length; pushes++) {
  const step = seeded(pushes)
  const cases = RUNS.filter(r => (r.pushes || BATCHES.length) === pushes)
  _it(step, async () => {
    await client.push(BATCHES.slice(pushes - 1, pushes))
    // Every landed span is readable from the spans table ({}) and the attribute index.
    const probes = RUNS.filter(r => r.id === 'all_spss_100' || r.id === 'suite').map(r => ({ ...r, pushes }))
    const ready = await client.waitFor(async () => {
      for (const run of probes) {
        if ((await check(run)).length) return false
      }
      return true
    })
    expect(ready).toBe(true)
    const landed = SPANS.filter(s => s.push < pushes)
    const traceIds = [...new Set(landed.map(s => s.traceId))]
    let numbering = []
    const numbered = await client.waitFor(async () => {
      numbering = nestedSetDiff(await client.nestedSetRows(traceIds), landed)
      return numbering.length === 0
    })
    expect(numbering).toEqual([])
    expect(numbered).toBe(true)
  }, prev && [prev])
  for (const run of cases) {
    _it(`grid traceql: ${run.name}`, async () => {
      expect(await check(run)).toEqual([])
    }, [step])
  }
  for (const run of AUTOCOMPLETE.filter(r => (r.pushes || BATCHES.length) === pushes)) {
    _it(`grid traceql autocomplete: ${run.name}`, async () => {
      expect(await checkAutocomplete(run)).toEqual([])
    }, [step])
  }
  prev = step
}

for (const run of METRICS) {
  _it(`grid traceql metrics: ${run.name}`, async () => {
    expect(await checkMetrics(run)).toEqual([])
  }, [seeded(BATCHES.length)])
}
