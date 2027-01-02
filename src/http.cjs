'use strict';
const ts = require('typescript');
const ident = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
const origin = /^https:\/\/[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*(?::[0-9]{1,5})?$/;
const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
function headers(node, fail) {
  if (!ts.isObjectLiteralExpression(node) || node.properties.length > 16)
    fail(node, 'Expected up to 16 literal HTTP headers');
  const seen = new Set();
  return node.properties.map((p) => {
    if (
      !ts.isPropertyAssignment(p) ||
      !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ||
      !/^[A-Za-z0-9-]{1,64}$/.test(p.name.text) ||
      !ts.isStringLiteral(p.initializer) ||
      !/^[ -~]{1,512}$/.test(p.initializer.text)
    )
      fail(p, 'Invalid HTTP header');
    const key = p.name.text.toLowerCase();
    if (
      seen.has(key) ||
      [
        'host',
        'connection',
        'content-length',
        'transfer-encoding',
        'upgrade',
        'authorization',
        'proxy-authorization',
        'cookie',
        'user-agent',
        'expect',
        'trailer',
        'te',
        'x-api-key',
      ].includes(key)
    )
      fail(p, 'Duplicate, sensitive or transport-owned HTTP header');
    seen.add(key);
    return [p.name.text, p.initializer.text];
  });
}
function declaration(d, names, common, items, fail) {
  if (!ts.isVariableDeclaration(d)) return false;
  const x = d.initializer,
    type = d.type?.getText();
  const ctor = x && ts.isNewExpression(x) && x.expression.getText() === 'Request';
  if (!ctor && !['Request', 'RequestInit'].includes(type)) return false;
  const init = type === 'RequestInit' && !ctor;
  if (
    !names.has(init ? 'RequestInit' : 'Request') ||
    !ts.isIdentifier(d.name) ||
    !ident.test(d.name.text) ||
    !x ||
    (ctor &&
      (x.typeArguments ||
        !x.arguments ||
        ![1, 2].includes(x.arguments.length) ||
        !ts.isStringLiteral(x.arguments[0]) ||
        (type && type !== 'Request')))
  )
    fail(d, 'Expected a named Request or RequestInit from forge:http');
  const opts = ctor ? x.arguments[1] : x;
  if (opts && !ts.isObjectLiteralExpression(opts)) fail(opts, 'Expected literal Request options');
  if (init) {
    if (common.has(d.name.text)) fail(d, 'Duplicate RequestInit');
    const values = readOptions(opts, fail, true, common);
    if (values.url || values.origins || values.suffix)
      fail(opts, 'RequestInit cannot define a target');
    common.set(d.name.text, values);
    return true;
  }
  const values = opts ? readOptions(opts, fail, true, common) : {};
  if (ctor) {
    if (values.url || values.origins) fail(d, 'Duplicate Request URL');
    values.url = x.arguments[0].text;
  }
  if (items.some((i) => i.name === d.name.text) || items.length >= 64)
    fail(d, 'Duplicate or excessive HTTP request');
  finish(d.name, d.getSourceFile().fileName, d, items, fail, { modern: true, ...values });
  return true;
}
function parse(call, file, items, fail) {
  const [name, opts] = call.arguments;
  if (
    call.arguments.length !== 2 ||
    call.typeArguments ||
    call.questionDotToken ||
    !ts.isStringLiteral(name) ||
    !ident.test(name.text) ||
    items.some((i) => i.name === name.text) ||
    items.length >= 64 ||
    !ts.isObjectLiteralExpression(opts)
  )
    fail(call, 'Expected defineHttp(unique name, literal options)');
  finish(name, file, call, items, fail, readOptions(opts, fail, false));
}
function readOptions(opts, fail, modern, common) {
  const values = Object.create(null);
  let base = {};
  for (const p of opts.properties) {
    if (
      modern &&
      ts.isSpreadAssignment(p) &&
      p === opts.properties[0] &&
      ts.isIdentifier(p.expression) &&
      common.has(p.expression.text)
    ) {
      base = common.get(p.expression.text);
      continue;
    }
    if (
      !ts.isPropertyAssignment(p) ||
      !ts.isIdentifier(p.name) ||
      Object.hasOwn(values, p.name.text)
    )
      fail(p, 'Expected distinct HTTP options');
    const k = p.name.text,
      v = p.initializer;
    if (modern && k === 'body' && ts.isStringLiteral(v) && Buffer.byteLength(v.text) <= 4096)
      values.body = v.text;
    else if (modern && k === 'method' && ts.isStringLiteral(v) && methods.includes(v.text))
      values.method = v.text;
    else if (modern && k === 'headers') values.headers = headers(v, fail);
    else if (
      ['url', 'group', 'dependsOn', 'userAgent', 'suffix', 'pathPrefix', 'redirectDomain'].includes(
        k,
      ) &&
      ts.isStringLiteral(v) &&
      /^[ -~]{1,1024}$/.test(v.text)
    )
      values[k] = v.text;
    else if (
      ['timeoutMs', 'deadlineMs', 'minIntervalMs', 'redirects'].includes(k) &&
      ts.isNumericLiteral(v) &&
      /^\d+$/.test(v.text) &&
      +v.text <= (k === 'redirects' ? 8 : 3600000) &&
      (+v.text || ['redirects', 'minIntervalMs'].includes(k))
    )
      values[k] = Number(v.text);
    else if (
      k === 'uuidParams' &&
      ts.isArrayLiteralExpression(v) &&
      v.elements.length > 0 &&
      v.elements.length <= 12 &&
      v.elements.every((e) => ts.isStringLiteral(e) && ident.test(e.text))
    )
      values.uuidParams = v.elements.map((e) => e.text);
    else if (
      k === 'pathExtensions' &&
      ts.isArrayLiteralExpression(v) &&
      v.elements.length > 0 &&
      v.elements.length <= 12 &&
      v.elements.every((e) => ts.isStringLiteral(e) && /^\.[a-zA-Z0-9]{1,10}$/.test(e.text))
    )
      values.pathExtensions = v.elements.map((e) => e.text);
    else if (
      k === 'origins' &&
      ts.isArrayLiteralExpression(v) &&
      v.elements.length > 0 &&
      v.elements.length <= 12 &&
      v.elements.every((e) => ts.isStringLiteral(e) && origin.test(e.text))
    )
      values.origins = v.elements.map((e) => e.text);
    else fail(p, 'Invalid or unsupported HTTP option ' + k);
  }
  return { ...base, ...values };
}
function finish(name, file, call, items, fail, values) {
  const opts = call;
  const spec = {
    method: 'GET',
    headers: [],
    name: name.text,
    file,
    line: call.getSourceFile().getLineAndCharacterOfPosition(call.getStart()).line + 1,
    group: name.text,
    timeoutMs: 5000,
    deadlineMs: 15000,
    minIntervalMs: 0,
    redirects: 0,
    userAgent: 'DeviceForge/1',
    ...values,
  };
  if (
    !ident.test(spec.group) ||
    (spec.dependsOn && !ident.test(spec.dependsOn)) ||
    spec.timeoutMs > spec.deadlineMs ||
    !!spec.url === !!spec.origins ||
    (spec.redirectDomain &&
      (!spec.redirects ||
        !spec.url ||
        spec.redirectDomain.length > 253 ||
        !/^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(spec.redirectDomain))) ||
    (spec.pathExtensions && !spec.pathPrefix) ||
    (spec.pathPrefix && (!spec.origins || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(spec.pathPrefix))) ||
    (spec.suffix && (!spec.origins || !/^\/[A-Za-z0-9_-]+$/.test(spec.suffix)))
  )
    fail(opts, 'Expected HTTPS template or allowed origins and valid HTTP limits');
  if (spec.url && !/^[ -~]{1,1024}$/.test(spec.url)) fail(call, 'Invalid HTTPS URL');
  if (spec.body !== undefined && ['GET', 'HEAD', 'OPTIONS'].includes(spec.method))
    fail(call, 'Method does not accept an HTTP body');
  if (spec.method !== 'GET' && (spec.origins || spec.redirects))
    fail(call, 'Only GET permits dynamic origins and redirects');
  spec.params = [];
  if (spec.url) {
    const host = spec.url.split('/').slice(0, 3).join('/');
    const path = spec.url.slice(host.length);
    if (
      !origin.test(host) ||
      !path.startsWith('/') ||
      /[^a-zA-Z0-9~!$&'()*+,;=:@%/?._-]/.test(
        path.replace(/\{[a-zA-Z][a-zA-Z0-9_]{0,47}\}/g, ''),
      ) ||
      /%(?![\da-fA-F]{2})/.test(path) ||
      /\/\.\.?(?:\/|$)/.test(path)
    )
      fail(opts, 'Expected fixed HTTPS origin and named URL parameters');
    spec.params = [...new Set(Array.from(path.matchAll(/\{(\w+)\}/g), (m) => m[1]))];
    if (spec.params.length > 12) fail(opts, 'Too many HTTP parameters');
  }
  if (spec.uuidParams?.some((p) => !spec.params.includes(p))) fail(opts, 'Unknown UUID parameter');
  items.push(spec);
}
function generate(items, quote, flows = []) {
  const receive = new Set(flows.flatMap((f) => f.steps.filter((s) => s.capture).map((s) => s.key)));
  const modern = items.some((i) => i.modern);
  const groups = [...new Set(items.map((i) => i.group))];
  const lines = [
    `#ifndef FORGE_HTTP_H
#define FORGE_HTTP_H
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
${modern ? 'typedef enum { ' + methods.map((m) => 'FORGE_HTTP_' + m).join(', ') + ' } forge_http_method_t;\ntypedef struct { const char *name, *value; } forge_http_header_t;' : ''}
${receive.size ? 'typedef struct { int status_code; const uint8_t *data; size_t size; } forge_http_response_t;' : ''}
typedef struct {
  const char *name, *user_agent;
  uint32_t timeout_ms, deadline_ms, min_interval_ms;
  int group, depends_on, redirects;
  ${modern ? 'forge_http_method_t method; const forge_http_header_t *headers; size_t header_count; const uint8_t *body; size_t body_size;' : ''}
  ${receive.size ? 'forge_http_response_t *response;' : ''}
} forge_http_request_t;
typedef struct {
  void *ctx;
  char *url;
  size_t capacity;
  bool (*get)(void *, const forge_http_request_t *, char *);
  ${modern ? 'bool (*fetch)(void *, const forge_http_request_t *, char *);' : ''}
} forge_http_client_t;
static inline bool forge_http_append(char **p, size_t *left, const char *s, bool encode) {
  static const char hex[] = "0123456789ABCDEF";
  if (!s || (encode && (!strcmp(s,".") || !strcmp(s,"..")))) return false;
  while (*s) {
    unsigned char c = (unsigned char)*s++;
    bool escape = encode && !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') || c == '-' || c == '.' || c == '_' || c == '~');
    size_t n = escape ? 3 : 1;
    if (*left <= n) return false;
    *left -= n;
    if (escape) { *(*p)++ = '%'; *(*p)++ = hex[c >> 4]; *(*p)++ = hex[c & 15]; }
    else *(*p)++ = (char)c;
  }
  **p = 0;
  return true;
}`,
    'enum { FORGE_HTTP_GROUP_COUNT = ' + groups.length + ' };',
  ];
  if (items.some((i) => i.uuidParams))
    lines.push(
      'static inline bool forge_http_uuid(const char *id) {',
      '  if (!id || strlen(id)!=36) return false;',
      '  for (int i=0;i<36;++i) {',
      "    if (i==8 || i==13 || i==18 || i==23) { if (id[i]!='-') return false; }",
      '    else if (!strchr("0123456789abcdefABCDEF",id[i])) return false;',
      '  }',
      '  return true;',
      '}',
    );
  for (const i of items) {
    if (i.dependsOn && !groups.includes(i.dependsOn))
      throw Error(i.file + ':' + i.line + ' Unknown HTTP group ' + i.dependsOn);
    const args = i.params.map((_, n) => ', const char *v' + n).join('');
    if (i.redirectDomain)
      lines.push(
        'static inline bool forge_redirect_' + i.name + '(const char *url) {',
        '  if (!url || strncmp(url,"https://",8)) return false;',
        "  const char *host=url+8, *end=strchr(host,'/');",
        '  static const char domain[]=' + quote(i.redirectDomain) + ';',
        '  if (!end || end-host>253 || end-host<(int)sizeof(domain)-1) return false;',
        '  const char *suffix=end-(sizeof(domain)-1);',
        "  if (suffix!=host && suffix[-1]!='.') return false;",
        '  for (const char *p=host;p<end;++p) {',
        "    char c=(*p>='A' && *p<='Z') ? (char)(*p+32) : *p;",
        "    if (!(c>='a' && c<='z') && !(c>='0' && c<='9') && c!='-' && c!='.') return false;",
        "    if (c=='.' && (p==host || p[-1]=='.')) return false;",
        '    if (p>=suffix && c!=domain[p-suffix]) return false;',
        '  }',
        '  for (const char *p=end;*p;++p) if ((unsigned char)*p<=32 || (unsigned char)*p>=127 || *p==92 || *p==35) return false;',
        '  return true;',
        '}',
      );
    if (i.pathPrefix)
      lines.push(
        'static inline const char *forge_check_path_' + i.name + '(const char *path) {',
        '  if (strncmp(path, ' +
          quote(i.pathPrefix) +
          ', ' +
          i.pathPrefix.length +
          ') || strstr(path, "..")) return NULL;',
        '  for (const char *p=path; *p; ++p) {',
        "    if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || strchr(\"/-_.,~\", *p))) return NULL;",
        '  }',
        ...(i.pathExtensions
          ? [
              "  const char *ext=strrchr(path,'.');",
              '  if (!ext || (' +
                i.pathExtensions.map((e) => 'strcmp(ext,' + quote(e) + ')').join(' && ') +
                ')) return NULL;',
            ]
          : []),
        '  return path;',
        '}',
      );
    if (i.origins)
      lines.push(
        'static inline const char *forge_origin_' + i.name + '(const char *url) {',
        '  if (!url) return NULL;',
        ...i.origins.map(
          (o) =>
            '  if (!strncmp(url, ' +
            quote(o + '/') +
            ', ' +
            (o.length + 1) +
            ')) return ' +
            (i.pathPrefix
              ? 'forge_check_path_' + i.name + '(url + ' + o.length + ')'
              : 'url + ' + o.length) +
            ';',
        ),
        '  return NULL;',
        '}',
      );
    lines.push(
      '// ' +
        i.file +
        ':' +
        i.line +
        ' ' +
        i.method +
        ' ' +
        i.name +
        '(' +
        i.params.join(', ') +
        ')',
      'static inline bool forge_url_' + i.name + '(char *url, size_t left' + args + ') {',
      '  if (!url || !left) return false;',
      ...(i.uuidParams || []).map(
        (name) => '  if (!forge_http_uuid(v' + i.params.indexOf(name) + ')) return false;',
      ),
      '  char *p = url;',
    );
    if (i.url) {
      const parts = i.url.split(/\{(\w+)\}/);
      lines.push(
        '  return ' +
          parts
            .map(
              (v, n) =>
                'forge_http_append(&p, &left, ' +
                (n % 2 ? 'v' + i.params.indexOf(v) + ', true' : quote(v) + ', false') +
                ')',
            )
            .join(' &&\n         ') +
          ';',
      );
    } else {
      lines.push(
        '  while (left && *p) { if ((unsigned char)*p <= 32 || (unsigned char)*p >= 127 || *p == 92 || *p == 35) return false; ++p; --left; }',
        '  if (!left || !forge_origin_' + i.name + '(url)) return false;',
        '  return forge_http_append(&p, &left, ' + quote(i.suffix || '') + ', false);',
      );
    }
    const payload = !['GET', 'HEAD', 'OPTIONS'].includes(i.method);
    const cb = i.modern ? 'fetch' : 'get';
    const signature =
      'static inline bool forge_' +
      cb +
      '_' +
      i.name +
      '(forge_http_client_t client' +
      args +
      (payload ? ', const uint8_t *body, size_t body_size' : '') +
      ') {';
    const captures = receive.has(i.name);
    lines.push(
      '}',
      captures
        ? signature
            .replace('forge_fetch_', 'forge_receive_')
            .replace(') {', ', forge_http_response_t *response) {')
        : signature,
    );
    if (captures)
      lines.push(
        '  if (response) { response->status_code = 0; response->data = NULL; response->size = 0; }',
      );
    if (i.headers.length)
      lines.push(
        '  static const forge_http_header_t headers[] = {' +
          i.headers.map(([key, value]) => '{' + quote(key) + ', ' + quote(value) + '}').join(', ') +
          '};',
      );
    if (payload) lines.push('  if ((body_size && !body) || body_size > INT32_MAX) return false;');
    if (i.body !== undefined)
      lines.push(
        '  if (!body) { body = (const uint8_t *)' +
          quote(i.body) +
          '; body_size = ' +
          Buffer.byteLength(i.body) +
          '; }',
      );
    const fields = [
      quote(i.name),
      quote(i.userAgent),
      i.timeoutMs,
      i.deadlineMs,
      i.minIntervalMs,
      groups.indexOf(i.group),
      groups.indexOf(i.dependsOn),
      i.redirects,
    ];
    if (modern)
      fields.push(
        'FORGE_HTTP_' + i.method,
        i.headers.length ? 'headers' : 'NULL',
        i.headers.length,
        payload ? 'body' : 'NULL',
        payload ? 'body_size' : 0,
      );
    if (receive.size) fields.push(captures ? 'response' : 'NULL');
    lines.push(
      '  ' +
        (payload || captures ? '' : 'static ') +
        'const forge_http_request_t req = {' +
        fields.join(', ') +
        '};',
      '  return client.' +
        cb +
        ' && forge_url_' +
        i.name +
        '(client.url, client.capacity' +
        i.params.map((_, n) => ', v' + n).join('') +
        ') &&',
      '         client.' + cb + '(client.ctx, &req, client.url);',
      '}',
    );
    if (captures)
      lines.push(
        signature,
        '  return forge_receive_' +
          i.name +
          '(client' +
          i.params.map((_, n) => ', v' + n).join('') +
          (payload ? ', body, body_size' : '') +
          ', NULL);',
        '}',
      );
  }
  return lines.concat('#endif', '').join('\n');
}
module.exports = { parse, generate, declaration };
