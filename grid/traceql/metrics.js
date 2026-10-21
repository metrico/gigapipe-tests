// Reference evaluator for TraceQL metrics in the grid: a metrics function over
// the oracle's result spans, which are exactly the spans search returns.

const oracle = require('./oracle')
const { cityHash64, sampleThreshold } = require('./cityhash')

// INTRINSIC_LABELS maps by-labels gigapipe reads from the spans table.
const INTRINSIC_LABELS = {
  name: s => s.name,
  'span:name': s => s.name,
  'service.name': s => s.attrs['service.name'],
  'resource.service.name': s => s.attrs['service.name'],
  rootServiceName: s => s.attrs['service.name']
}

// NESTED_SET_LABELS maps the nested-set intrinsics to their numbering field.
const NESTED_SET_LABELS = { nestedSetLeft: 'left', nestedSetRight: 'right', nestedSetParent: 'parent' }

/**
 * byValue is a span's value of a by-label, '' when it has none; a nested-set
 * value is an int, `int <n>`.
 */
const byValue = (s, label) => {
  if (INTRINSIC_LABELS[label]) return INTRINSIC_LABELS[label](s)
  if (NESTED_SET_LABELS[label]) return `int ${s.ns[NESTED_SET_LABELS[label]]}`
  const key = label.replace(/^(span|resource)\./, '')
  return s.attrs[key] === undefined ? '' : s.attrs[key]
}

const seconds = (s) => s.durationNs / 1e9

// quantile interpolates linearly between the closest ranks.
const quantile = (xs, q) => {
  const sorted = [...xs].sort((a, b) => a - b)
  const i = Math.max(0, Math.min(sorted.length - 1, q * (sorted.length - 1)))
  const lo = Math.floor(i)
  return lo + 1 < sorted.length ? sorted[lo] * (1 - (i - lo)) + sorted[lo + 1] * (i - lo) : sorted[lo]
}

/**
 * histogramBucket is the power-of-2 upper bound of a span's duration in ns.
 * @param s {{durationNs: number}}
 */
const histogramBucket = (s) => s.durationNs > 0 ? 2 ** Math.ceil(Math.log2(s.durationNs)) : 0

// aggregate applies the metrics function m to spans; window is the bucket
// width in seconds. Its argument is the duration in seconds or a nested-set
// value.
const aggregate = (m, spans, window) => {
  const fn = m.fn
  const durs = () => {
    if (NESTED_SET_LABELS[m.attr]) return spans.map(s => s.ns[NESTED_SET_LABELS[m.attr]])
    if (m.attr !== 'duration') throw new Error(`oracle: ${fn} over ${m.attr}`)
    return spans.map(seconds)
  }
  switch (fn) {
    case 'count_over_time': return spans.length
    case 'rate': return spans.length / window
    case 'avg_over_time': return durs().reduce((a, b) => a + b, 0) / spans.length
    case 'sum_over_time': return durs().reduce((a, b) => a + b, 0)
    case 'min_over_time': return Math.min(...durs())
    case 'max_over_time': return Math.max(...durs())
    case 'quantile_over_time': return quantile(durs(), m.q === undefined ? 0.5 : m.q)
    case 'histogram_over_time': return spans.length
  }
  throw new Error(`oracle: metrics function ${fn}`)
}

// seriesLabels returns the labels of a range series of m in a group.
const seriesLabels = (m, group) => {
  if (m.fn === 'histogram_over_time') return group
  if (m.by) return group
  if (m.fn === 'quantile_over_time') return { p: String(m.q === undefined ? 0.5 : m.q) }
  return { __name__: m.fn }
}

/**
 * labelKey is a canonical key of a label set.
 * @param labels {Object<string, string>}
 */
const labelKey = (labels) => Object.keys(labels).sort().map(k => `${k}=${labels[k]}`).join(',')

// groupOf returns the group labels of a span: its by-label values, or its
// duration bucket for histogram_over_time.
const groupOf = (m, s) => {
  if (m.fn === 'histogram_over_time') return { __bucket: String(histogramBucket(s) / 1e9) }
  return Object.fromEntries((m.by || []).map(l => [l, byValue(s, l)]))
}

// hint returns the value of the first hint named key that parse accepts
// (returns non-null), or null.
const hint = (hints, key, parse) => {
  for (const [k, v] of hints || []) {
    if (k !== key) continue
    const x = parse(v)
    if (x !== null) return x
  }
  return null
}

/**
 * sampleFraction is the sample hint when it is a number in (0, 1), or null.
 * @param hints {Array<[string, string]>|undefined}
 */
const sampleFraction = (hints) => {
  const f = hint(hints, 'sample', v => /^\d+(\.\d+)?$/.test(v) ? Number(v) : null)
  return f !== null && f > 0 && f < 1 ? f : null
}

/**
 * exemplarLimit is the exemplars hint: the cap per series, 0 for false, or
 * null without one.
 * @param hints {Array<[string, string]>|undefined}
 */
const exemplarLimit = (hints) => hint(hints, 'exemplars', v => v === 'false' ? 0 : /^\d+$/.test(v) ? Number(v) : null)

// Metrics functions whose results measure volume.
const VOLUMES = new Set(['count_over_time', 'rate', 'sum_over_time', 'histogram_over_time', 'compare'])

/**
 * sampleScale is what a sampled result of m multiplies by: 1/fraction for a
 * volume, 1 for a value read off the spans (avg, min, max, quantiles) or
 * without a sample.
 * @param m {Object} the metrics node of the case AST
 * @param fraction {number|null} from sampleFraction()
 */
const sampleScale = (m, fraction) => fraction !== null && VOLUMES.has(m.fn) ? 1 / fraction : 1

/**
 * sample keeps the result spans in the hash sample of fraction: by trace id
 * when the pipeline relates spans across a trace, else by span id.
 */
const sample = (pipeline, found, fraction) => {
  const bound = sampleThreshold(fraction)
  const id = oracle.needsWholeTrace(pipeline) ? s => s.traceId : s => s.spanId
  return found.filter(s => cityHash64(id(s)) < bound)
}

/**
 * thin keeps limit of the sorted items, spread evenly: item
 * floor((2i+1)·n / 2·limit) for i < limit; all of them when limit is null or
 * at least their number.
 */
const thin = (items, limit) => limit === null || items.length <= limit
  ? items
  : Array.from({ length: limit }, (_, i) => items[Math.floor((2 * i + 1) * items.length / (2 * limit))])

/**
 * range returns the expected series of a range query:
 * [{labels, samples: {ts (ms): value}, buckets: {ts: [span]}, exemplarBuckets: [ts]}],
 * with zero values left out. Spans fall in the step bucket of their start
 * time; exemplarBuckets are the buckets with an exemplar, in order.
 * @param m {Object} the metrics node of the case AST
 * @param found {Object[]} the result spans
 * @param step {number} ms
 * @param limit {number|null} the exemplar cap per series
 * @param scale {number} from sampleScale()
 */
const range = (m, found, step, limit = null, scale = 1) => {
  const series = new Map()
  for (const s of found) {
    const group = groupOf(m, s)
    const labels = seriesLabels(m, group)
    const key = labelKey(labels)
    if (!series.has(key)) series.set(key, { labels, buckets: {} })
    const ts = Math.floor(s.start / step) * step
    ;(series.get(key).buckets[ts] = series.get(key).buckets[ts] || []).push(s)
  }
  return [...series.values()].map(({ labels, buckets }) => {
    const samples = {}
    for (const [ts, spans] of Object.entries(buckets)) {
      const v = aggregate(m, spans, step / 1000) * scale
      if (v !== 0) samples[ts] = v
    }
    const exemplarBuckets = thin(Object.keys(buckets).map(Number).sort((a, b) => a - b), limit)
    return { labels, samples, buckets, exemplarBuckets }
  })
}

// instant returns the expected series of an instant query: [{labels, value}].
const instant = (m, found, from, to, scale = 1) => {
  const groups = new Map()
  for (const s of found) {
    const labels = groupOf(m, s)
    const key = labelKey(labels)
    if (!groups.has(key)) groups.set(key, { labels, spans: [] })
    groups.get(key).spans.push(s)
  }
  return [...groups.values()].map(({ labels, spans }) => ({ labels, value: aggregate(m, spans, (to - from) / 1000) * scale }))
}

/**
 * compare returns the expected compare() series, [{labels, value}]: per
 * attribute value of the baseline spans, the count of those in the selection
 * and of the rest, each when non-zero and multiplied by scale; the top `count`
 * values per key by total.
 */
const compare = (m, baseline, from, to, scale = 1) => {
  const filter = m.compare.filter
  const selected = (s) => s.start > from && s.start <= to && (filter === null || oracle.matches(s, filter))
  const counts = new Map()
  for (const s of baseline) {
    const sel = selected(s)
    for (const [k, v] of Object.entries(s.attrs)) {
      if (!counts.has(k)) counts.set(k, new Map())
      const c = counts.get(k).get(v) || { selection: 0, baseline: 0 }
      c[sel ? 'selection' : 'baseline']++
      counts.get(k).set(v, c)
    }
  }
  const top = m.compare.count || 10
  const out = []
  for (const [k, vals] of counts) {
    const ranked = [...vals.entries()].sort((a, b) => (b[1].selection + b[1].baseline) - (a[1].selection + a[1].baseline))
    if (ranked.length > top) {
      const total = ([, c]) => c.selection + c.baseline
      if (total(ranked[top - 1]) === total(ranked[top])) throw new Error(`oracle: compare top ${top} of ${k} is a tie`)
    }
    for (const [v, c] of ranked.slice(0, top)) {
      for (const type of ['selection', 'baseline']) {
        if (c[type] > 0) out.push({ labels: { __meta_type: type, [k]: v }, value: c[type] * scale })
      }
    }
  }
  return out
}

/**
 * metrics returns the expected result of a metrics case: range series, or
 * instant series, or compare series; or the error result of
 * oracle.resultSpans(). The query's sample and exemplars hints apply; a sampled
 * result scales by sampleScale().
 * @param query {Object} the case AST, with metrics
 * @param all {Object[]} from oracle.dataset()
 * @param opts {{from: number, to: number, step: number, instant?: boolean, rounds: number, pushes?: number}}
 */
const metrics = (query, all, opts) => {
  const m = query.metrics
  let found = oracle.resultSpans(query.pipeline, all, opts)
  if (found.error) return found
  const fraction = sampleFraction(query.hints)
  if (fraction !== null) found = sample(query.pipeline, found, fraction)
  const scale = sampleScale(m, fraction)
  if (m.fn === 'compare') return compare(m, found, opts.from, opts.to, scale)
  if (opts.instant) return m.fn === 'histogram_over_time' ? [] : instant(m, found, opts.from, opts.to, scale)
  return range(m, found, opts.step, exemplarLimit(query.hints), scale)
}

module.exports = { metrics, labelKey, histogramBucket, sampleFraction, sampleScale, exemplarLimit, thin }
