/** Verify the actual ASAR production dependency closure before publication. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../desktop-agent/package.json', import.meta.url));
const asar = require('@electron/asar');

export function verifyDesktopPackage(archive) {
  const files = new Set(asar.listPackage(archive).map(name => name.replaceAll('\\', '/')));
  const missing = [], visited = new Set();
  const native = name => name.slice(1).split('/').join(path.sep);
  const isFile = name => {
    if (!files.has(name)) return false;
    try { return !asar.statFile(archive, native(name)).files; }
    catch { return false; } // Includes broken package links in a malformed archive.
  };
  const manifest = name => JSON.parse(asar.extractFile(archive, native(name)).toString('utf8'));
  function resolvePackage(owner, dependency) {
    let directory = owner;
    while (true) {
      const candidate = path.posix.join(directory, 'node_modules', dependency, 'package.json');
      if (isFile(candidate)) return candidate;
      if (directory === '/') return null;
      directory = path.posix.dirname(directory);
    }
  }
  function visit(filename) {
    if (visited.has(filename)) return;
    visited.add(filename);
    if (visited.size > 10000) throw new Error('Packaged dependency traversal exceeded its bound');
    const pkg = manifest(filename), directory = path.posix.dirname(filename);
    if (pkg.main) {
      const main = path.posix.resolve(directory, pkg.main);
      if (![main, `${main}.js`, `${main}.json`, `${main}.node`, `${main}/index.js`, `${main}/index.json`, `${main}/index.node`].some(isFile)) {
        missing.push({ package: filename, entry: pkg.main });
      }
    }
    const optional = pkg.optionalDependencies || {};
    for (const dependency of new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(optional)])) {
      if (dependency === 'electron') continue; // Supplied by the signed Electron runtime.
      const resolved = resolvePackage(directory, dependency);
      if (resolved) visit(resolved);
      else if (!(dependency in optional)) missing.push({ package: filename, dependency });
    }
  }
  if (!isFile('/package.json')) throw new Error('Packaged application manifest is missing');
  visit('/package.json');
  return { status: missing.length ? 'failed' : 'passed', application_version: manifest('/package.json').version,
    checked_packages: visited.size, missing };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const archive = process.argv[2];
  if (!archive || !fs.existsSync(archive)) throw new Error('Supply an existing packaged app.asar');
  const result = verifyDesktopPackage(archive);
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'passed') process.exitCode = 1;
}
