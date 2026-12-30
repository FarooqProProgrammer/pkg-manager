const { execFileSync } = require('node:child_process');
const path = require('node:path');

/** The CLI tests run dist/cli.js, so build it from the current source first. */
module.exports = () => {
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc')], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
  });
};
