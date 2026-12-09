import { expect, test } from 'bun:test'
import { blenderStream, streamProtocol } from '../functions/api/_blenderStream'
const frame = (id: number, method: string, params: unknown[] = []) => JSON.stringify({jsonrpc:'2.0', id, method, params})
test('stream limits four selected confirmed subscriptions and filters provider replies', () => {
  const s = streamProtocol('pool', 'venue')
  expect(s.request(frame(1, 'slotSubscribe')).method).toBe('slotSubscribe')
  expect(s.request(frame(2, 'accountSubscribe', ['pool', {encoding:'jsonParsed'}])).params).toEqual(['pool', {encoding:'base64', commitment:'confirmed'}])
  s.request(frame(3, 'accountSubscribe', ['venue']))
  s.request(frame(4, 'logsSubscribe', [{mentions:['pool']}]))
  for (let n = 1; n <= 4; n++) s.response(JSON.stringify({jsonrpc:'2.0',id:n,result:10+n}))
  expect(() => s.request(frame(5,'accountSubscribe',['foreign']))).toThrow()
  expect(() => s.request(frame(5,'sendTransaction',['ops']))).toThrow()
  expect(() => s.request(frame(5,'slotSubscribe'))).toThrow()
  expect(s.response(JSON.stringify({jsonrpc:'2.0',method:'logsNotification',params:{subscription:11}}))).toBeNull()
  expect(s.response(JSON.stringify({jsonrpc:'2.0',method:'slotNotification',params:{subscription:11}}))).toContain('slotNotification')
  s.request(frame(5,'slotUnsubscribe',[11])); s.response(JSON.stringify({jsonrpc:'2.0',id:5,result:true}))
  s.request(frame(6,'slotSubscribe'))
  expect(s.response(JSON.stringify({jsonrpc:'2.0',id:6,error:{message:'private provider URL'}}))).not.toContain('private provider')
})
test('stream rejects unrelated origins and ordinary HTTP before provider access', async () => {
  const url = 'https://torosol.fun/api/blender/stream'
  expect((await blenderStream(new Request(url), {})).status).toBe(426)
  expect((await blenderStream(new Request(url, {headers:{Origin:'https://foreign.example',Upgrade:'websocket'}}), {})).status).toBe(403)
})

test('venue stream admits only the selected account and its confirmed logs', async () => {
  const protocol = streamProtocol('venue', 'venue')
  expect(protocol.request(frame(1, 'logsSubscribe', [{mentions:['venue']}])).params)
    .toEqual([{mentions:['venue']}, {commitment:'confirmed'}])
  expect(protocol.request(frame(2, 'accountSubscribe', ['venue'])).params)
    .toEqual(['venue', {encoding:'base64', commitment:'confirmed'}])
  expect(() => protocol.request(frame(3, 'logsSubscribe', [{mentions:['pool']}]))).toThrow()
  for (const query of ['', '?venue=foo&pool=bar', '?venue=invalid']) {
    const response = await blenderStream(new Request('https://torosol.fun/api/blender/stream' + query,
      {headers:{Upgrade:'websocket'}}), {})
    expect(response.status).toBe(400)
  }
})

