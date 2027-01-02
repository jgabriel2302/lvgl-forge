'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, decoder, session, connect } = require('../src/telemetry.cjs');
const { readProject } = require('../src/board.cjs');
const packet = 'LF1 11200 1250 50 2 135484 114556 113716 102388 2688056 5669520 5666552 5636084';
test('USB framing handles split records, oversized logs and CRLF without forwarding other output', () => {
  const found = [],
    read = decoder((s) => found.push(s));
  read(Buffer.from('boot\n' + packet.slice(0, 12)));
  read(Buffer.from(packet.slice(12) + '\r\n' + 'a'.repeat(5000)));
  read(Buffer.from(packet + '\n' + packet + '\nother\n'));
  assert.equal(found.length, 2);
  assert.equal(found[0].fps, 40);
  assert.equal(found[0].ram.used, 135484);
  assert.equal(found[0].psram.min, 5666552);
  assert.equal(found[0].timeouts, 2);
});
test('USB rejects invalid numbers, inconsistent heaps and incomplete packets', () => {
  for (const bad of [
    '',
    'LF1 22',
    packet + ' 1',
    packet.replace('1250', '0'),
    packet.replace('135484', '-1'),
    packet.replace('135484', '4294967296'),
    packet.replace('114556', '10'),
  ])
    assert.equal(parse(bad), undefined);
  assert.equal(parse('LF1 2000 1000 0 0 20 80 10 70 0 0 0 0').fps, 0);
});
test('USB session keeps at most 60 measurements, handles reset, stale and close', () => {
  let receive,
    last,
    closed = 0;
  const s = session(
    (m) => (last = m),
    (_, rate, callback) => {
      receive = callback;
      return () => closed++;
    },
  );
  s.start('test', 115200);
  for (let i = 0; i < 80; i++) receive({ state: 'Live', sample: { uptime: i * 1000, fps: i } });
  assert.equal(last.history.length, 60);
  assert.equal(last.history[0], 20);
  receive({ state: 'Live', sample: { uptime: 1, fps: 3 } });
  assert.deepEqual(last.history, [3]);
  receive({ state: 'Stale' });
  s.publish();
  assert.equal(last.sample, undefined);
  assert(s.active);
  s.close();
  s.close();
  assert.equal(closed, 1);
  assert.equal(last.state, 'Disconnected');
  assert.equal(s.active, false);
});
test('USB config allows only known speeds, without project-selected ports', () => {
  const project = (telemetry) => readProject('index.tsx', () => JSON.stringify({ telemetry }));
  assert.equal(project({ baudRate: 115200 }).telemetry.baudRate, 115200);
  for (const invalid of [{ port: '/dev/null' }, { baudRate: 123 }, null, 'auto'])
    assert.throws(() => project(invalid), /telemetry/);
  if (['darwin', 'linux'].includes(process.platform))
    assert.throws(() => connect('/dev/null', 115200, () => {}), /available USB/);
});

test('LF2 isolates animation intervals, metrics and view frames', () => {
  const found = [],
    extras = [];
  const read = decoder(
    (x) => found.push(x),
    (x) => extras.push(x),
  );
  read(
    Buffer.from(
      packet.replace('LF1', 'LF2') +
        ' 6 150\nLFM wifi.rssi=-50 http.status=503\nLFS demo /menu 1\nLFM bad=text\n',
    ),
  );
  assert.equal(found[0].motionMs, 150);
  assert.equal(found[0].motionFrames, 6);
  assert.equal(extras.length, 2);
  assert.equal(extras[0].metrics['http.status'], 503);
  assert.equal(extras[1].event.path, '/menu');
  assert.equal(parse(packet.replace('LF1', 'LF2') + ' 3 0'), undefined);
});
test('reconnect uses same port and ignores old callbacks, sync is gated and stops on close', async () => {
  const callbacks = [],
    output = [],
    writes = [];
  const s = session(
    (x) => output.push(x),
    (port, baud, cb) => {
      assert.equal(port, 'dev');
      callbacks.push(cb);
      return Object.assign(() => {}, { write: (line) => !!writes.push(line) });
    },
    2,
  );
  const event = { id: 'demo', path: '/menu', index: 1 };
  s.start('dev', 115200, {
    id: 'demo',
    routes: ['/menu'],
    selection: { state: 'item', route: '/menu', max: 2 },
  });
  const live = { state: 'Live', sample: parse(packet) };
  callbacks[0](live);
  assert.equal(s.send(event), false);
  callbacks[0]({ event });
  assert.equal(s.send({ ...event, index: 3 }), false);
  assert.equal(s.send({ ...event, path: '/secret' }), false);
  assert.equal(s.send(event), true);
  assert.deepEqual(writes, ['LFS demo /menu 1\n']);
  callbacks[0]({ state: 'Stale' });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(callbacks.length, 2);
  callbacks[1](live);
  callbacks[0]({ state: 'Disconnected' });
  assert.equal(output.at(-1).state, 'Live');
  callbacks[1]({ state: 'Disconnected' });
  s.close();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(callbacks.length, 2);
  assert.equal(output.at(-1).state, 'Disconnected');
});
test('allocation samples are bounded, complete and tied to the same USB frame', () => {
  let receive, last;
  const sessionA = session(
    (m) => (last = m),
    (_, rate, callback) => {
      receive = callback;
      return () => {};
    },
  );
  sessionA.start('test', 115200);
  const read = decoder((sample) => receive({ state: 'Live', sample }), receive);
  const a = 'LFA 11200 2 component.Face 32 0 64 1 0\n';
  const b = 'LFA 11200 2 service.artwork 0 0 300 0 1\n';
  read(Buffer.from(a + b + packet + '\n'));
  assert.equal(last.allocations[0].internal, 32);
  assert.equal(last.allocations[1].failed, 1);
  for (const bad of [
    a,
    a + a + b,
    a + b.replace('11200', '11100'),
    a + b.replace('300 0', '300 1'),
    a + b.replace('service.artwork', '../name'),
  ]) {
    read(Buffer.from(bad + packet + '\n'));
    assert.deepEqual(last.allocations, []);
  }
  sessionA.close();
});
