import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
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
  const {stdout: version} = await run(browser, ['--version']);
  const dir = await mkdtemp(path.join(tmpdir(), 'cn-result-ownership-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const bundle = await build({
    entryPoints: ['tests/fixtures/game-result-ownership.tsx'], write: false,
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
  const result = Promise.withResolvers();
  const seen = new Set();
  const server = createServer((request, response) => {
    seen.add(request.method + ' ' + request.url?.split('?')[0]);
    if (request.method === 'GET' && request.url === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(`<main id="round"></main><script>
        function reportError(text) {fetch('/fail', {method:'POST', body:String(text).slice(0,900)})}
        addEventListener('error', e => reportError(e.message || 'Fixture script failed'), true);
        addEventListener('unhandledrejection', e => reportError(e.reason));
      </script><script src="/fixture.js"></script>`);
    } else if (request.method === 'GET' && request.url === '/fixture.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(bundle.outputFiles[0].contents);
    } else if (request.method === 'POST' && request.url === '/pass') {
      response.writeHead(204).end();
      result.resolve();
    } else if (request.method === 'POST' && request.url === '/fail') {
      let error = '';
      request.on('data', chunk => { error = (error + chunk).slice(0,900); });
      request.on('end', () => { response.writeHead(204).end(); result.reject(Error(error)); });
    } else {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const {port} = server.address();
  const child = spawn(browser, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
    '--disable-dev-shm-usage', '--disable-extensions', '--no-first-run', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + path.join(dir, 'profile'), `http://127.0.0.1:${port}/`],
    {stdio: ['ignore', 'ignore', 'pipe']});
  const closed = once(child, 'close');
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-1200); });
  // A temporary loopback fixture supplies the receipt directly to the test,
  // independently of Chromium's console logging and its version-specific flags.
  const deadline = setTimeout(() => result.reject(Error('Local browser fixture timed out')), 30000);
  try {
    await Promise.race([result.promise, closed.then(([code, signal]) => { throw Error(`Browser exited (${code}, ${signal})`); })]);
  } catch (error) {
    assert.fail(`${error.message} [${version.trim()}; requests: ${[...seen].join(', ') || 'none'}]\n${stderr}`);
  } finally {
    clearTimeout(deadline);
    child.kill();
    server.closeAllConnections();
    server.close();
    await closed;
  }
});
