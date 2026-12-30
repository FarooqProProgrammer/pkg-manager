import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENV = ['PKGM_HOME', 'YARN_CACHE_FOLDER', 'NPM_CONFIG_CACHE', 'npm_config_registry'] as const;

/** A temporary home, caches and project. `dispose` removes them and restores the environment. */
export function createSandbox(): { tmp: string; project: string; dispose: () => void } {
  const previous = ENV.map((key) => process.env[key]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgm-sandbox-'));
  for (const key of ENV) {
    process.env[key] = path.join(tmp, key);
    fs.mkdirSync(path.join(tmp, key));
  }
  const project = path.join(tmp, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'package.json'), '{}\n');

  return {
    tmp,
    project,
    dispose() {
      ENV.forEach((key, i) => {
        if (previous[i] === undefined) delete process.env[key];
        else process.env[key] = previous[i];
      });
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}
