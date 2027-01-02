'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'dist');
const { version } = require('../package.json');
fs.mkdirSync(out, { recursive: true });
for (const folder of ['.', 'packages/create-device-forge']) {
  const cwd = path.join(root, folder);
  const pkg = require(path.join(cwd, 'package.json'));
  if (pkg.version !== version) throw Error('Version mismatch: ' + pkg.name);
  const [pack] = JSON.parse(
    execFileSync(
      process.execPath,
      [process.env.npm_execpath, 'pack', '--json', '--ignore-scripts', '--pack-destination', out],
      { cwd, encoding: 'utf8' },
    ),
  );
  const files = pack.files.map((f) => f.path);
  for (const file of ['README.md', 'LICENSE', ...Object.values(pkg.bin)])
    if (!files.includes(file)) throw Error('Missing ' + file);
  for (const file of files)
    if (/(^|\/)(node_modules|\.env|\.npmrc|\.git)(\/|$)/.test(file))
      throw Error('Unexpected ' + file);
  console.log(pack.filename, pack.size, 'bytes', pack.integrity);
}
const name = 'device-forge-' + version + '.tgz';
const hash = require('node:crypto')
  .createHash('sha256')
  .update(fs.readFileSync(path.join(out, name)))
  .digest('hex');
fs.writeFileSync(
  path.join(out, 'device-forge.rb'),
  `class DeviceForge < Formula
  desc "Build embedded LVGL interfaces with TypeScript"
  homepage "https://github.com/jgabriel2302/device-forge"
  url "https://registry.npmjs.org/device-forge/-/${name}"
  sha256 "${hash}"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir[libexec/"bin/*"]
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/device-forge --version")
  end
end
`,
);
