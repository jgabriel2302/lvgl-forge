'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const lockfile = 'device-forge.components.lock.json';
const manifest = 'forge-component.json';
const namePattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const byName = (a, b) => (a.name < b.name ? -1 : a.name === b.name ? 0 : 1);

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function object(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function valid(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}
function directory(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  check(!stat || stat.isDirectory(), 'Expected a directory without links: ' + file);
  return !!stat;
}
function read(file) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.nlink === 1, 'Expected a regular file without links: ' + file);
  return fs.readFileSync(file);
}

// Check each segment before reading anything, including paths from the lock.
function sourceDir(root, source) {
  const parts = source.split('/');
  check(
    parts.every((p) => namePattern.test(p)) && parts[0].toLowerCase() !== 'components',
    'Use a local component directory inside the project, outside components/: ' + source,
  );
  let file = root;
  for (const part of parts) {
    file = path.join(file, part);
    check(directory(file), 'Missing component directory: ' + file);
  }
  return file;
}

function snapshot(dir) {
  const files = new Map();
  const hash = createHash('sha256');
  const seen = new Set();
  for (const file of fs.readdirSync(dir).sort()) {
    check(
      file === manifest || /^[A-Za-z][A-Za-z0-9_-]*\.(tsx?|jsx)$/.test(file),
      'Unsupported component file: ' + file,
    );
    check(!seen.has(file.toLowerCase()), 'Case collision: ' + file);
    seen.add(file.toLowerCase());
    const bytes = read(path.join(dir, file));
    files.set(file, bytes);
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  check(files.has(manifest), 'Missing ' + manifest + ' in ' + dir);
  const pkg = JSON.parse(files.get(manifest).toString());
  check(
    object(pkg) &&
      Object.keys(pkg).every((key) => ['name', 'version', 'entry', 'dependencies'].includes(key)),
    'Unsupported component manifest fields in ' + dir,
  );
  const { name, version, entry, dependencies = {} } = pkg;
  check(
    valid(name, namePattern) && valid(version, versionPattern) && object(dependencies),
    'Invalid component name, version or dependencies in ' + dir,
  );
  check(
    files.has(entry) && /\.[jt]sx$/.test(entry),
    'Missing JSX or TSX component entry in ' + dir,
  );
  for (const [dep, v] of Object.entries(dependencies)) {
    check(
      namePattern.test(dep) && valid(v, versionPattern),
      'Expected an exact dependency version for ' + dep,
    );
  }
  return {
    files,
    info: { name, version, entry, dependencies, integrity: 'sha256-' + hash.digest('base64') },
  };
}

function resolve(root, sources) {
  const packages = new Map(),
    active = new Set();
  function visit(source, expected, version) {
    const { info, files } = snapshot(sourceDir(root, source));
    const key = info.name.toLowerCase();
    check(
      !expected || (expected === info.name && version === info.version),
      'Expected component ' + expected + '@' + version + ' at ' + source,
    );
    check(!active.has(key), 'Circular dependency: ' + info.name);
    const prev = packages.get(key);
    check(!prev || prev.source === source, 'Conflicting component sources: ' + info.name);
    if (prev) return prev;
    const pkg = { ...info, source, direct: false, files };
    packages.set(key, pkg);
    active.add(key);
    for (const [dep, v] of Object.entries(info.dependencies)) {
      visit(path.posix.join(path.posix.dirname(source), dep), dep, v);
    }
    active.delete(key);
    return pkg;
  }
  for (const source of sources) visit(source).direct = true;
  return Array.from(packages.values()).sort(byName);
}

function lock(packages) {
  return { format: 1, components: packages.map(({ files, ...record }) => record) };
}

// Validate all destinations before changing any of them. Stage complete
// directories and move removed packages aside until the lock has committed.
function apply(root, dir, old, packages, installed, missing) {
  const next = lock(packages);
  const transaction = fs.mkdtempSync(path.join(root, '.forge-install-'));
  const undo = [];
  let clean = true;
  try {
    if (!directory(dir)) {
      fs.mkdirSync(dir);
      undo.push(() => fs.rmdirSync(dir));
    }
    const names = new Set(packages.map((p) => p.name));
    for (const pkg of old.components) {
      if (names.has(pkg.name) || !installed.has(pkg.name)) continue;
      const dest = path.join(dir, pkg.name);
      const backup = path.join(transaction, 'old-' + pkg.name);
      fs.renameSync(dest, backup);
      undo.push(() => fs.renameSync(backup, dest));
    }
    for (const pkg of packages) {
      if (!missing.has(pkg.name)) continue;
      const dest = path.join(dir, pkg.name);
      const staged = path.join(transaction, 'new-' + pkg.name);
      fs.mkdirSync(staged);
      for (const [name, bytes] of pkg.files)
        fs.writeFileSync(path.join(staged, name), bytes, { flag: 'wx' });
      fs.renameSync(staged, dest);
      undo.push(() => fs.renameSync(dest, staged));
    }
    if (!isDeepStrictEqual(old, next)) {
      const file = path.join(transaction, lockfile);
      fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
      fs.renameSync(file, path.join(root, lockfile));
    }
  } catch (error) {
    clean = false;
    for (const rollback of undo.reverse()) rollback();
    clean = true;
    throw error;
  } finally {
    if (clean) fs.rmSync(transaction, { recursive: true });
  }
}

function manage(dir, args) {
  const [action, value] = args;
  check(
    ['add', 'remove', 'list', 'install', 'verify'].includes(action) &&
      args.length === (action === 'add' || action === 'remove' ? 2 : 1),
    'Usage: device-forge components add <directory> | remove <name> | list | install | verify',
  );
  const root = fs.realpathSync(dir);
  const file = path.join(root, lockfile);
  const old = fs.lstatSync(file, { throwIfNoEntry: false })
    ? JSON.parse(read(file).toString())
    : lock([]);
  check(
    object(old) &&
      old.format === 1 &&
      Array.isArray(old.components) &&
      old.components.every(
        (p) => object(p) && typeof p.source === 'string' && typeof p.direct === 'boolean',
      ),
    'Invalid component lockfile',
  );
  const sources = old.components.filter((p) => p.direct).map((p) => p.source);
  let packages = resolve(root, sources);
  check(
    isDeepStrictEqual(lock(packages), old),
    'Component source or lockfile changed. Restore the locked versions.',
  );
  if (action === 'add') {
    const source = value.replace(/^\.\//, '').replace(/\/$/, '');
    packages = resolve(root, [...sources, source]);
  } else if (action === 'remove') {
    const pkg = packages.find((p) => p.name === value);
    check(pkg?.direct, 'Not a direct component: ' + value);
    packages = resolve(
      root,
      sources.filter((s) => s !== pkg.source),
    );
  }
  const dest = path.join(root, 'components');
  const entries = directory(dest) ? fs.readdirSync(dest) : [];
  const installed = new Set();
  for (const pkg of old.components) {
    if (!entries.includes(pkg.name)) continue;
    const target = path.join(dest, pkg.name);
    check(
      directory(target) && snapshot(target).info.integrity === pkg.integrity,
      'Installed component modified: ' + pkg.name,
    );
    installed.add(pkg.name);
  }
  const missing = new Set();
  for (const pkg of packages) {
    if (installed.has(pkg.name)) continue;
    check(
      !entries.some((x) => x.toLowerCase() === pkg.name.toLowerCase()),
      'Component destination already exists: ' + pkg.name,
    );
    check(action !== 'verify', 'Missing installed component: ' + pkg.name);
    missing.add(pkg.name);
  }
  if (
    !['list', 'verify'].includes(action) &&
    (missing.size || !isDeepStrictEqual(old, lock(packages)))
  ) {
    apply(root, dest, old, packages, installed, missing);
  }
  return {
    lockfile,
    components: lock(packages).components.map((p) => ({
      ...p,
      entry: './components/' + p.name + '/' + p.entry,
      installed: action !== 'list' || !missing.has(p.name),
    })),
  };
}
module.exports = { manage };
