'use strict';
const fs = require('node:fs');
const http = require('node:http');
const { preview } = require('./compiler.cjs');

// The wrapper handles reloads without modifying the preview's hashed script policy.
const shell = `<!doctype html><meta charset="utf-8"><title>Device Forge</title>
<style>body{margin:0;background:#191e26;color:white}iframe{display:block;width:100%;height:100vh;border:0}pre{position:fixed;top:0;left:0;right:0;margin:0;padding:14px;background:#792b34;white-space:pre-wrap}</style>
<iframe title="Device preview" src="/preview"></iframe><pre hidden></pre>
<script>let rev=0;const box=document.querySelector('pre');
new EventSource('/events').onmessage=({data})=>{const s=JSON.parse(data);
box.textContent=s.error;box.hidden=!s.error;
if(rev!==s.rev)document.querySelector('iframe').src='/preview';rev=s.rev;};</script>`;
function serve(input, load, port, report) {
  const files = new Map(),
    clients = new Set();
  let html = '',
    rev = 0,
    error = '';
  const stamp = (name) => {
    const s = fs.statSync(name, { throwIfNoEntry: false });
    return s && s.mtimeMs + ':' + s.size;
  };
  const watch = (name) => files.set(name, stamp(name));
  const send = (res) => res.write('data: ' + JSON.stringify({ rev, error }) + '\n\n');
  function render() {
    files.clear();
    try {
      watch(input);
      const { result, options } = load(input, watch);
      html = preview(result.root, { ...options, controls: true });
      rev++;
      error = '';
    } catch (e) {
      error = e.message;
      console.error(error);
    }
    for (const res of clients) send(res);
  }
  render();
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.host !== '127.0.0.1:' + server.address().port || req.method !== 'GET') {
      res.writeHead(403);
      return res.end();
    }
    if (req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      clients.add(res);
      res.on('close', () => clients.delete(res));
      send(res);
      return;
    }
    if (!['/', '/preview'].includes(req.url)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Frame-Options': 'SAMEORIGIN',
    });
    res.end(req.url === '/' ? shell : html);
  });
  server.on('error', (e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port;
    report({ url, input }, 'Device Forge · ' + url + ' · Ctrl+C to stop');
    const timer = setInterval(() => {
      try {
        for (const [name, last] of files)
          if (stamp(name) !== last) {
            render();
            break;
          }
      } catch (e) {
        console.error(e.message);
      }
    }, 250);
    timer.unref();
    server.once('close', () => clearInterval(timer));
  });
  return server;
}
module.exports = { serve };
