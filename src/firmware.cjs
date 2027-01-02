'use strict';
const { spawn } = require('node:child_process');

function validate(config) {
  if (
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    !Object.hasOwn(config, 'verify') ||
    Object.keys(config).some((k) => !['verify', 'upload'].includes(k))
  )
    throw Error(
      'Configure firmware.verify and optionally firmware.upload in the project manifest.',
    );
  for (const [key, args] of Object.entries(config)) {
    if (
      !Array.isArray(args) ||
      !args.length ||
      args.length > 64 ||
      args.some((s) => typeof s !== 'string' || !s.length || /[\0\r\n]/.test(s)) ||
      args[0] === '{port}' ||
      args.filter((a) => a === '{port}').length !== Number(key === 'upload')
    )
      throw Error(
        'Invalid firmware.' +
          key +
          ' command. Use an argument array and one {port} argument for upload.',
      );
  }
}
// Arduino CLI environment variables take precedence over its explicit config file.
function isolatedEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('ARDUINO_')),
  );
}
function execute(args, cwd, write, interactive = false, managed = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(args[0], args.slice(1), {
      cwd,
      shell: false,
      env: managed ? isolatedEnv() : process.env,
      stdio: [interactive ? 'inherit' : 'ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', write);
    child.once('error', reject);
    child.once('close', (code, signal) =>
      code === 0 ? resolve() : reject(Error(args[0] + ' exited with ' + (signal || code))),
    );
  });
}
async function run(config, port, { build, flash }) {
  validate(config);
  if (port !== undefined && (!port || !config.upload))
    throw Error('Upload requires a port and firmware.upload.');
  await build(config.verify);
  if (port !== undefined) await flash(config.upload.map((a) => (a === '{port}' ? port : a)));
}
module.exports = { isolatedEnv, validate, execute, run };
