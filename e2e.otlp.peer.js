const {
  _it,
  axiosGet,
  clokiExtUrl,
  clokiWriteUrl,
  extraHeaders,
  shard,
  start,
  testID
} = require('./common')

// A client span names the service it calls in peer.service. The span still
// belongs to the service that emitted it: filing it under the callee would give
// the callee a span carrying the caller's resource attributes (service.version,
// host, ...), and the caller would lose its outgoing calls.
const peerTestID = testID + 'peer'
const caller = 'peer-caller-' + testID
const callee = 'peer-callee-' + testID
let peerTraceId

_it('otlp traces: should push a client span naming its callee', async () => {
  const { Resource } = require('@opentelemetry/resources')
  const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node')
  const { SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base')
  const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-proto')
  const { SpanKind } = require('@opentelemetry/api')

  const provider = new NodeTracerProvider({
    resource: new Resource({ 'service.name': caller, 'service.version': '1.4.0' })
  })
  provider.addSpanProcessor(new SimpleSpanProcessor(new OTLPTraceExporter({
    headers: { 'X-Scope-OrgID': '1', 'X-Shard': shard, ...extraHeaders },
    url: 'http://' + clokiWriteUrl + '/v1/traces'
  })))
  const span = provider.getTracer('peer-service-e2e').startSpan('GET /pay', {
    kind: SpanKind.CLIENT,
    attributes: { 'peer.service': callee, testId: peerTestID }
  })
  peerTraceId = span.spanContext().traceId
  span.end()
  await provider.forceFlush()
  await provider.shutdown()
  await new Promise(f => setTimeout(f, 2000))
})

const searchCount = async (q) => {
  const req = 'http://' + clokiExtUrl + '/api/search' +
    `?start=${Math.floor(start / 1000)}&end=${Math.floor(Date.now() / 1000) + 60}` +
    `&q=${encodeURIComponent(q)}&limit=10`
  const res = await axiosGet(req, { headers: { 'X-Scope-OrgID': '1' } })
  return res.data.traces.length
}

_it('otlp traces: should file a client span under its own service', async () => {
  expect(await searchCount(`{.testId="${peerTestID}" && .service.name="${caller}"}`)).toBe(1)
}, ['otlp traces: should push a client span naming its callee'])

_it('otlp traces: should not file a client span under its callee', async () => {
  expect(await searchCount(`{.testId="${peerTestID}" && .service.name="${callee}"}`)).toBe(0)
  expect(await searchCount(`{.testId="${peerTestID}" && .peer.service="${callee}"}`)).toBe(1)
}, ['otlp traces: should push a client span naming its callee'])

// The trace view re-derives each span's service when serving a trace by id. It
// must agree with search: the client span shows under the caller, and still
// carries peer.service naming the callee. As in Tempo, service.name lives on
// the resource, not in the span's own attributes.
_it('otlp traces: should show a client span under its own service in the trace view', async () => {
  const res = await axiosGet(`http://${clokiExtUrl}/tempo/api/traces/${peerTraceId.toUpperCase()}`,
    { headers: { 'X-Scope-OrgID': '1' } })
  const resourceSpans = res.data.resourceSpans[0]
  const span = resourceSpans.instrumentationLibrarySpans[0].spans[0]
  const attr = (attrs, key) => ((attrs || []).find(a => a.key === key) || { value: {} }).value.stringValue
  expect(span.serviceName).toBe(caller)
  expect(attr(resourceSpans.resource.attributes, 'service.name')).toBe(caller)
  expect(attr(span.attributes, 'service.name')).toBeUndefined()
  expect(attr(span.attributes, 'peer.service')).toBe(callee)
}, ['otlp traces: should push a client span naming its callee'])
