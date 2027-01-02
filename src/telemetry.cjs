'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const rates = [9600, 19200, 38400, 57600, 115200, 230400];

function parse(line) {
  const v2 = /^LF2(?: [0-9]{1,10}){14}\r?$/.test(line);
  if (!v2 && !/^LF1(?: [0-9]{1,10}){12}\r?$/.test(line)) return;
  const nums = line.slice(4).trim().split(' ').map(Number);
  const [uptime, ms, frames, timeouts] = nums;
  if (nums.some((n) => n > 0xffffffff) || ms < 100 || ms > 60000 || frames > ms * 2) return;
  function heap(i) {
    const [used, free, min, largest] = nums.slice(i, i + 4);
    if (min > free || largest > free || used + free > 0xffffffff) return;
    return { used, free, min, largest };
  }
  const ram = heap(4),
    psram = heap(8);
  if (!ram || !psram || (!ram.used && !ram.free)) return;
  const [motionFrames, motionMs] = nums.slice(12);
  if (v2 && (motionMs > 120000 || motionFrames > motionMs * 2)) return;
  return {
    ...(v2 ? { motionFrames, motionMs } : {}),
    uptime,
    ms,
    frames,
    fps: (frames * 1000) / ms,
    timeouts,
    ram,
    psram,
  };
}

// Bound memory even on a noisy console without newlines. Discard all other logs.
function decoder(accept, other = () => {}) {
  let remainder = '';
  return (chunk) => {
    for (const [index, part] of chunk.toString('latin1').split('\n').entries()) {
      if (index) {
        const sample = remainder && parse(remainder);
        if (sample) accept(sample);
        else if (remainder) {
          const event = extra(remainder);
          if (event) other(event);
        }
        remainder = '';
      }
      if (remainder !== null)
        remainder = remainder.length + part.length > 512 ? null : remainder + part;
    }
  };
}
function ports() {
  const pattern =
    process.platform === 'darwin'
      ? /^cu\.(?:usb|wchusb|SLAB_USB|SiliconLabs|FTDI)[\w.-]*$/i
      : /^tty(?:ACM|USB)\d+$/;
  return fs
    .readdirSync('/dev', { withFileTypes: true })
    .filter((x) => x.isCharacterDevice() && pattern.test(x.name))
    .map((x) => '/dev/' + x.name)
    .sort();
}
function connect(port, baud, send, writable = false) {
  if (!rates.includes(baud) || !ports().includes(port))
    throw Error('Select an available USB serial port.');
  const reader = spawn(
    '/usr/bin/python3',
    [
      '-I',
      '-S',
      path.join(__dirname, 'usb-reader.py'),
      port,
      String(baud),
      writable ? 'sync' : 'read',
    ],
    { stdio: ['pipe', 'pipe', 'ignore'] },
  );
  let closed = false,
    watch,
    previous = 0;
  const finished = new Promise(resolve => reader.once('close', resolve));
  const stop = () => {
    clearTimeout(watch);
    closed = true;
    reader.stdin.end();
    return finished;
  };
  function fail(message) {
    if (closed) return;
    stop();
    send({ state: 'Disconnected', message });
  }
  if (writable)
    stop.write = (line) =>
      !closed &&
      reader.stdin.writable &&
      reader.stdin.writableLength < 512 &&
      reader.stdin.write(line);
  reader.stdin.on('error', () => fail('USB reader stopped.'));
  reader.on('error', () => fail('USB reader requires /usr/bin/python3.'));
  reader.on('close', () =>
    fail('USB unavailable. Check cable, permissions and other serial monitors.'),
  );
  const arm = (ms) => {
    clearTimeout(watch);
    watch = setTimeout(() => {
      if (!closed)
        send({
          state: 'Stale',
          port,
          message: 'No recent LF1 frame. Check firmware and baud rate.',
        });
    }, ms);
  };
  send({ state: 'Waiting', port });
  arm(5500);
  reader.stdout.on(
    'data',
    decoder(
      (sample) => {
        const now = Date.now();
        if (closed || now - previous < 80) return;
        previous = now;
        send({ state: 'Live', port, sample });
        arm(Math.max(3500, 3 * sample.ms));
      },
      (msg) => {
        if (!closed) send(msg);
      },
    ),
  );
  return stop;
}

function validSync(c) {
  return (
    c &&
    typeof c === 'object' &&
    typeof c.id === 'string' &&
    /^[a-zA-Z][\w-]{0,23}$/.test(c.id) &&
    Array.isArray(c.routes) &&
    c.routes.length > 0 &&
    c.routes.length <= 64 &&
    c.routes.every((p) => typeof p === 'string' && /^\/[\w/-]{0,55}$/.test(p)) &&
    (!c.selection ||
      (c.routes.includes(c.selection.route) &&
        typeof c.selection.state === 'string' &&
        /^[a-zA-Z_]\w{0,47}$/.test(c.selection.state) &&
        Number.isInteger(c.selection.max) &&
        c.selection.max >= 1 &&
        c.selection.max <= 15))
  );
}
function compatible(c, e) {
  return (
    validSync(c) &&
    e?.id === c.id &&
    c.routes.includes(e.path) &&
    Number.isInteger(e.index) &&
    (c.selection?.route === e.path ? e.index >= 0 && e.index <= c.selection.max : e.index === -1)
  );
}
function extra(line) {
  const block =
    /^LFA (\d{1,10}) (\d{1,2}) ((?:runtime|service|store|component)\.[A-Za-z_][A-Za-z0-9_]{0,31}) (\d{1,10}) (\d{1,10}) (\d{1,10}) (\d{1,10}) (\d{1,10})\r?$/.exec(
      line,
    );
  if (block) {
    const [, time, total, owner, ...fields] = block;
    const [internal, psram, peak, blocks, failed] = fields.map(Number);
    if (
      +time > 0xffffffff ||
      +total < 1 ||
      +total > 32 ||
      fields.some((x) => +x > 0xffffffff) ||
      internal + psram > peak ||
      blocks > internal + psram ||
      (!blocks && (internal || psram))
    )
      return;
    return {
      allocation: {
        time: +time,
        total: +total,
        row: { owner, internal, psram, peak, blocks, failed },
      },
    };
  }
  const m = /^LFS ([\w-]{1,24}) (\/[\w/-]{0,55}) (-1|\d{1,2})\r?$/.exec(line);
  if (m) return { event: { id: m[1], path: m[2], index: Number(m[3]) } };
  if (/^LFM(?: [A-Za-z][\w.]{0,26}=-?\d{1,10}){1,20}\r?$/.test(line))
    return {
      metrics: Object.fromEntries(
        line
          .trim()
          .split(' ')
          .slice(1)
          .map((pair) => {
            const [key, value] = pair.split('=');
            return [key, Number(value)];
          }),
      ),
    };
}
function session(post, open = connect, delay = 800) {
  let stop,
    timer,
    generation = 0,
    target,
    retries = 0,
    history = [],
    motion = [],
    last = { state: 'Disconnected' },
    received = 0;
  let pending,
    allocations = [];
  let snapshot,
    metrics = {},
    lastWrite = 0;
  function publish() {
    post({
      ...last,
      history: history.slice(),
      motion: motion.slice(),
      metrics,
      allocations,
      type: 'usb.status',
      sync: target?.sync,
    });
  }
  function reset() {
    received = 0;
    history = [];
    motion = [];
    metrics = {};
    pending = undefined;
    allocations = [];
    snapshot = undefined;
  }
  function detach() {
    generation++;
    clearTimeout(timer);
    const end = stop;
    stop = undefined;
    return end?.();
  }
  function retry(next) {
    pending = undefined;
    allocations = [];
    detach();
    snapshot = undefined;
    const wait = Math.min(delay * 2 ** Math.min(4, retries++), 10000);
    last = {
      ...next,
      state: next.state === 'Stale' ? 'Stale' : 'Reconnecting',
      port: target.port,
      message: 'Retrying in ' + wait + ' ms',
    };
    timer = setTimeout(attempt, wait);
    publish();
  }
  function receive(next) {
    if (next.event) {
      if (!compatible(target.sync, next.event)) return;
      snapshot = next.event;
      if (last.state === 'Live') post({ type: 'usb.event', event: snapshot });
      return;
    }
    if (next.allocation) {
      const { time, total, row } = next.allocation;
      if (pending?.time !== time) pending = { time, total, rows: new Map() };
      if (pending.total !== total || pending.rows.has(row.owner) || pending.rows.size >= total)
        pending.invalid = true;
      else pending.rows.set(row.owner, row);
      return;
    }
    if (next.metrics) {
      metrics = next.metrics;
      return;
    }
    if (next.state === 'Live') {
      allocations =
        pending &&
        !pending.invalid &&
        pending.time === next.sample.uptime &&
        pending.rows.size === pending.total
          ? [...pending.rows.values()]
          : [];
      pending = undefined;
      if (next.sample.uptime < received) {
        history = [];
        motion = [];
        snapshot = undefined;
      }
      retries = 0;
      received = next.sample.uptime;
      history.push(next.sample.fps);
      if (history.length > 60) history.shift();
      if (next.sample.motionMs > 0) {
        motion.push({ ms: next.sample.motionMs, frames: next.sample.motionFrames });
        if (motion.length > 60) motion.shift();
      }
    } else if (['Disconnected', 'Stale'].includes(next.state)) return retry(next);
    last = next;
    publish();
  }
  function attempt() {
    const token = ++generation;
    try {
      const end = open(
        target.port,
        target.baud,
        (m) => {
          if (token === generation) receive(m);
        },
        !!target.sync,
      );
      if (token === generation) stop = end;
      else end();
    } catch {
      retry({ state: 'Disconnected' });
    }
  }
  function close() {
    const finished = detach();
    target = undefined;
    reset();
    last = { state: 'Disconnected' };
    publish();
    return finished;
  }
  return {
    get connection() { return target && { ...target }; },
    publish,
    close,
    get active() {
      return !!target;
    },
    start(port, baud, sync) {
      if (target) return;
      target = { port, baud, sync: validSync(sync) ? sync : undefined };
      retries = 0;
      reset();
      attempt();
    },
    send(e) {
      if (
        last.state !== 'Live' ||
        !snapshot ||
        !compatible(target?.sync, e) ||
        !stop?.write ||
        Date.now() - lastWrite < 15
      )
        return false;
      lastWrite = Date.now();
      return stop.write('LFS ' + e.id + ' ' + e.path + ' ' + e.index + '\n');
    },
  };
}
module.exports = { rates, parse, decoder, ports, connect, session, validSync, compatible };
