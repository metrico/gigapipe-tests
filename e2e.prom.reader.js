const axios = require('axios')
const {clokiExtUrl, _it, testID, clokiWriteUrl, shard, axiosPost, extraHeaders, start, end} = require('./common')

_it('should post /api/v1/labels with empty result', async () => {
    let fd = new URLSearchParams()
    fd.append('end', `${Math.floor(Date.now() / 1000)}`)
    fd.append('start', `${Math.floor((Date.now() - 1 * 3600 * 1000) / 1000)}`)
    let labels = await axiosPost(`http://${clokiExtUrl}/api/v1/labels`, fd, {
        headers: {
            'X-Scope-OrgID': '1',
            'Content-Type': 'application/x-www-form-urlencoded'
        }
    })
    expect(labels.data.data.find(d => d===`${testID}_LBL`)).toBeTruthy()

    fd = new URLSearchParams()
    fd.append('start', `${Math.floor((Date.now() - 25 * 3600 * 1000) / 1000)}`)
    fd.append('end', `${Math.floor((Date.now() - 24 * 3600 * 1000) / 1000)}`)
    labels = await axiosPost(`http://${clokiExtUrl}/api/v1/labels`, fd, {
        headers: {
            'X-Scope-OrgID': '1',
            'Content-Type': 'application/x-www-form-urlencoded'
        }
    })
    expect(labels.data.data.find(d => d===`${testID}_LBL`)).toBeFalsy()
}, ['should post /api/v1/labels'])

_it('should get /api/v1/labels with empty result', async () => {
    let fd = new URLSearchParams()
    fd.append('end', `${Math.floor(Date.now() / 1000)}`)
    fd.append('start', `${Math.floor((Date.now() - 3600 * 1000) / 1000)}`)
    let labels = await axios.get(`http://${clokiExtUrl}/api/v1/labels?${fd}`, {
        headers: {
            'X-Scope-OrgID': '1',
            ...extraHeaders
        }
    })
    expect(labels.data.data.find(d => d===`${testID}_LBL`)).toBeTruthy()

    fd = new URLSearchParams()
    fd.append('start', `${Math.floor((Date.now() - 25 * 3600 * 1000) / 1000)}`)
    fd.append('end', `${Math.floor((Date.now() - 24 * 3600 * 1000) / 1000)}`)
    console.log(`--------------------- http://${clokiExtUrl}/api/v1/labels?${fd}`)
    labels = await axios.get(`http://${clokiExtUrl}/api/v1/labels?${fd}`, {
        headers: {
            'X-Scope-OrgID': '1',
            ...extraHeaders
        }
    })
    expect(labels.data.data.find(d => d===`${testID}_LBL`)).toBeFalsy()
}, ['should post /api/v1/labels'])

_it('should post /api/v1/series with time context', async () => {
    let fd = new URLSearchParams()
    fd.append('match[]', `{${testID}_LBL="ok"}`)
    fd.append('end', `${Math.floor(Date.now() / 1000)}`)
    fd.append('start', `${Math.floor((Date.now() - 3600 * 1000) / 1000)}`)
    let labels = await axiosPost(`http://${clokiExtUrl}/api/v1/series`, fd, {
        headers: {
            'X-Scope-OrgID': '1',
            'Content-Type': 'application/x-www-form-urlencoded'
        }
    })
    expect(labels.data.data && labels.data.data.length).toBeTruthy()

    fd = new URLSearchParams()
    fd.append('match[]', `{${testID}_LBL="ok"}`)
    fd.append('start', `${Math.floor((Date.now() - 25 * 3600 * 1000) / 1000)}`)
    fd.append('end', `${Math.floor((Date.now() - 24 * 3600 * 1000) / 1000)}`)
    labels = await axiosPost(`http://${clokiExtUrl}/api/v1/series`, fd, {
        headers: {
            'X-Scope-OrgID': '1',
            'Content-Type': 'application/x-www-form-urlencoded'
        }
    })
    expect(labels.data.data && labels.data.data.length).toBeFalsy()
}, ['should post /api/v1/labels'])

_it('should get /api/v1/series with time context', async () => {
    let fd = new URLSearchParams()
    fd.append('match[]', `{${testID}_LBL="ok"}`)
    fd.append('end', `${Math.floor(Date.now() / 1000)}`)
    fd.append('start', `${Math.floor((Date.now() - 3600 * 1000) / 1000)}`)
    let labels = await axios.get(`http://${clokiExtUrl}/api/v1/series?${fd}`, {
        headers: {
            'X-Scope-OrgID': '1',
            ...extraHeaders
        }
    })
    expect(labels.data.data && labels.data.data.length).toBeTruthy()

    fd = new URLSearchParams()
    fd.append('match[]', `{${testID}_LBL="ok"}`)
    fd.append('start', `${Math.floor((Date.now() - 25 * 3600 * 1000) / 1000)}`)
    fd.append('end', `${Math.floor((Date.now() - 24 * 3600 * 1000) / 1000)}`)
    labels = await axios.get(`http://${clokiExtUrl}/api/v1/series?${fd}`, {
        headers: {
            'X-Scope-OrgID': '1',
            ...extraHeaders
        }
    })
    expect(labels.data.data && labels.data.data.length).toBeFalsy()
}, ['should post /api/v1/labels'])

_it('should read datadog metrics', async () => {
    const fd = new URLSearchParams()
    fd.append('query', `DDMetric_${testID}{}`)
    fd.append('end', Math.floor(Date.now()/1000+1))
    fd.append('start', Math.floor(Date.now() / 1000 - 600))
    fd.append('step', '15s')
    let res = null
    console.log(`http://${clokiExtUrl}/api/v1/query_range?${fd}`)
    try {
        res = await axios.get(`http://${clokiExtUrl}/api/v1/query_range?${fd}`, {
            headers: {
                'X-Scope-OrgID': '1',
                ...extraHeaders
            }
        })
        expect(res.status).toEqual(200)
        res.data.data.stats = null;
        res.data.data.result.forEach(r => {
            expect(r.metric.__name__).toEqual(`DDMetric_${testID}`)
            r.metric.__name__ = null
            r.values.forEach(v => {
                v[0] = 0
                expect(parseFloat(v[1])).toEqual(0.7)
            })
            r.values = [r.values[0]]
        })
        expect(res.data).toMatchSnapshot()
    } catch (e) {
        console.log(JSON.stringify(e.response?.data, null, 1))
        throw e
    }
}, ['should send datadog metrics'])

_it('should read datadog metrics', async () => {
    const fd = new URLSearchParams()
    fd.append('query', `DDMetric_${testID}{}`)
    fd.append('end', Math.floor(Date.now()/1000+1))
    fd.append('start', Math.floor(Date.now() / 1000 - 600))
    fd.append('step', '15s')
    let res = null
    console.log(`http://${clokiExtUrl}/api/v1/query_range?${fd}`)
    try {
        res = await axios.get(`http://${clokiExtUrl}/api/v1/query_range?${fd}`, {
            headers: {
                'X-Scope-OrgID': '1',
                ...extraHeaders
            }
        })
        expect(res.status).toEqual(200)
        res.data.data.stats = null;
        res.data.data.result.forEach(r => {
            expect(r.metric.__name__).toEqual(`DDMetric_${testID}`)
            r.metric.__name__ = null
            r.values.forEach(v => {
                v[0] = 0
                expect(parseFloat(v[1])).toEqual(0.7)
            })
            r.values = [r.values[0]]
        })
        expect(res.data).toMatchSnapshot()
    } catch (e) {
        console.log(JSON.stringify(e.response?.data, null, 1))
        throw e
    }
}, ['should send datadog metrics'])

_it ('should read prometheus.remote.write', async () => {
    const fd = new URLSearchParams()
    fd.append('query', `{test_id="${testID}_RWR",route="v1/prom/remote/write"}`)
    fd.append('end', Math.floor(end/1000+1))
    fd.append('start', Math.floor(start / 1000))
    fd.append('step', '15s')
    let res = null
    console.log(`http://${clokiExtUrl}/api/v1/query_range?${fd}`)
    try {
        res = await axios.get(`http://${clokiExtUrl}/api/v1/query_range?${fd}`, {
            headers: {
                'X-Scope-OrgID': '1',
                ...extraHeaders
            }
        })
        expect(res.status).toEqual(200)
        res.data.data.stats = null;
        res.data.data.result.forEach(r => {
            expect(r.metric.test_id).toEqual(`${testID}_RWR`)
            r.metric.test_id = null
            r.values.forEach(v => {
                v[0] = Math.floor(v[0]) - Math.floor(start / 1000)
                expect(parseFloat(v[1])).toEqual(123)
            })
            r.values = [r.values[0]]
        })
        expect(res.data).toMatchSnapshot()
    } catch (e) {
        console.log(JSON.stringify(e.response?.data, null, 1))
        throw e
    }
}, ['should send prometheus.remote.write'])

_it('should read prometheus style series', async () => {
    const fd = new URLSearchParams()
    fd.append('match[]', `DDMetric_${testID}`)
    fd.append('end', Math.floor(Date.now()/1000+1))
    fd.append('start', Math.floor(Date.now() / 1000 - 600))
    fd.append('step', '15s')
    let res = null
    console.log(`http://${clokiExtUrl}/api/v1/query_range?${fd}`)
    try {
        res = await axios.get(`http://${clokiExtUrl}/api/v1/series?${fd}`, {
            headers: {
                'X-Scope-OrgID': '1',
                ...extraHeaders
            }
        })
        expect(res.status).toEqual(200)
        console.log(res.data)
        res.data.data.stats = null;
        res.data.data.forEach(r => {
            expect(r.__name__).toEqual(`DDMetric_${testID}`)
            r.__name__ = null
        })
        expect(res.data).toMatchSnapshot()
    } catch (e) {
        console.log(JSON.stringify(e.response?.data, null, 1))
        throw e
    }
}, ['should send datadog metrics'])

_it('should read prometheus style series 2', async () => {
    const fd = new URLSearchParams()
    fd.append('match[]', `DDMetric_${testID}{}`)
    fd.append('end', Math.floor(Date.now()/1000+1))
    fd.append('start', Math.floor(Date.now() / 1000 - 600))
    fd.append('step', '15s')
    let res = null
    console.log(`http://${clokiExtUrl}/api/v1/query_range?${fd}`)
    try {
        res = await axios.get(`http://${clokiExtUrl}/api/v1/series?${fd}`, {
            headers: {
                'X-Scope-OrgID': '1',
                ...extraHeaders
            }
        })
        expect(res.status).toEqual(200)
        console.log(res.data)
        res.data.data.stats = null;
        res.data.data.forEach(r => {
            expect(r.__name__).toEqual(`DDMetric_${testID}`)
            r.__name__ = null
        })
        expect(res.data).toMatchSnapshot()
    } catch (e) {
        console.log(JSON.stringify(e.response?.data, null, 1))
        throw e
    }
}, ['should send datadog metrics'])

_it('should read prometheus style series 3', async () => {
    const fd = new URLSearchParams()
    fd.append('match[]', `DDMetric_${testID}{resource1_name="dummyhost"}`)
    fd.append('end', Math.floor(Date.now()/1000+1))
    fd.append('start', Math.floor(Date.now() / 1000 - 600))
    fd.append('step', '15s')
    let res = null
    console.log(`http://${clokiExtUrl}/api/v1/query_range?${fd}`)
    try {
        res = await axios.get(`http://${clokiExtUrl}/api/v1/series?${fd}`, {
            headers: {
                'X-Scope-OrgID': '1',
                ...extraHeaders
            }
        })
        expect(res.status).toEqual(200)
        console.log(res.data)
        res.data.data.stats = null;
        res.data.data.forEach(r => {
            expect(r.__name__).toEqual(`DDMetric_${testID}`)
            r.__name__ = null
        })
        expect(res.data).toMatchSnapshot()
    } catch (e) {
        console.log(JSON.stringify(e.response?.data, null, 1))
        throw e
    }
}, ['should send datadog metrics'])

const anchorID = `${testID}_ANCHOR`

_it('anchor regex: push metrics', async () => {
    const {pushTimeseries} = require('prometheus-remote-write')
    const fetch = require('node-fetch')
    const ts = []
    for (const service of ['load-generator', 'ad']) {
        for (let i = start; i < end; i += 15000) {
            ts.push({
                labels: { __name__: 'anchor_metric', test_id: anchorID, service },
                samples: [{ value: 1, timestamp: i }]
            })
        }
    }
    const res = await pushTimeseries(ts, {
        url: `http://${clokiWriteUrl}/api/v1/prom/remote/write`,
        fetch: (input, opts) => {
            opts.headers['X-Scope-OrgID'] = '1'
            opts.headers['X-Shard'] = shard
            opts.headers = { ...opts.headers, ...extraHeaders }
            return fetch(input, opts)
        }
    })
    expect(res.status).toEqual(204)
    await new Promise(f => setTimeout(f, 2000))
})

const itShouldMatchMetricServices = (name, query, services) => {
    _it(`anchor regex: ${name}`, async () => {
        const fd = new URLSearchParams()
        fd.append('query', query)
        fd.append('end', Math.floor(end / 1000 + 1))
        fd.append('start', Math.floor(start / 1000))
        fd.append('step', '15s')
        const res = await axios.get(`http://${clokiExtUrl}/api/v1/query_range?${fd}`, {
            headers: { 'X-Scope-OrgID': '1', ...extraHeaders }
        })
        const got = [...new Set(res.data.data.result.map(r => r.metric.service))].sort()
        expect(got).toEqual(services)
    }, ['anchor regex: push metrics'])
}

itShouldMatchMetricServices('promql =~ matches the whole value',
    `anchor_metric{test_id="${anchorID}", service=~"ad"}`, ['ad'])
itShouldMatchMetricServices('promql !~ keeps partial matches',
    `anchor_metric{test_id="${anchorID}", service!~"ad"}`, ['load-generator'])
itShouldMatchMetricServices('promql =~ with wildcards',
    `anchor_metric{test_id="${anchorID}", service=~".*ad.*"}`, ['ad', 'load-generator'])
