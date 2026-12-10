import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {build} from 'esbuild';

const run = promisify(execFile);

test('mounted round result ignores earlier rounds and players, including sign-out', async t => {
  let browser = process.env.CHROME_BIN;
  if (!browser) {
    for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
      try { await run(name, ['--version']); browser = name; break; } catch {}
    }
  }
  if (!browser) return t.skip('A local Chromium browser is required for the mounted component');
  const dir = await mkdtemp(path.join(tmpdir(), 'cn-result-ownership-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await build({
    entryPoints: ['tests/fixtures/game-result-ownership.tsx'], outfile: path.join(dir, 'fixture.js'),
    bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic',
    define: {'process.env.NODE_ENV': '"production"'},
    plugins: [{name: 'local-result-claims', setup(plugin) {
      plugin.onResolve({filter: /^(\.\/AuthProvider|@\/lib\/game-session)$/}, args => ({path: args.path, namespace: 'test'}));
      plugin.onLoad({filter: /.*/, namespace: 'test'}, args => ({
        contents: args.path === './AuthProvider' ? 'export const useAuth=()=>window.useFixtureAuth();'
          : 'export const gameProgress={claimResult:(...args)=>window.claimFixtureResult(...args)};',
      }));
    }}],
  });
  const html = path.join(dir, 'index.html');
  await writeFile(html, '<main id="round"></main><pre id="failure"></pre><script src="fixture.js"></script>');
  const child = spawn(browser, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
    '--disable-dev-shm-usage', '--disable-extensions', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
    '--enable-logging=stderr', '--user-data-dir=' + path.join(dir, 'profile'), pathToFileURL(html).href],
    {stdio: ['ignore', 'ignore', 'pipe']});
  const closed = once(child, 'close');
  const deadline = setTimeout(() => child.kill(), 15000);
  try {
    for await (const line of createInterface({input: child.stderr})) {
      if (line.includes('CN_RESULT_PASS')) return;
      assert.ok(!line.includes('CN_RESULT_FAIL'), line);
    }
    assert.fail('The local browser ended before the fixture reported a result');
  } finally {
    clearTimeout(deadline);
    child.kill();
    await closed;
  }
});
