// QA-only packaging driver: copy the source shell into two known release payloads.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [qa, upstreamResources, candidateResources] = process.argv.slice(2);
const asar = require(path.join(qa, 'tools', 'node_modules', '@electron', 'asar'));
const base = '7c8f7dc68a6a4509f0f05e160b04315d8c046de9';
(async () => {
  const archive = path.join(candidateResources, 'app.asar');
  const shell = path.join(qa, 'shell');
  asar.extractAll(archive, shell);
  for (const name of fs.readdirSync('desktop')) {
    const source = path.join('desktop', name);
    if (!fs.statSync(source).isFile() || name === 'build-identity-before-pack.cjs') continue;
    if (/\.(cjs|js|html|css)$/.test(name) || ['tab-strings.json', 'interface-size-strings.json', 'icon.png'].includes(name)) {
      fs.copyFileSync(source, path.join(shell, name));
    }
  }
  await asar.createPackage(shell, archive + '.next');
  fs.rmSync(archive);
  fs.renameSync(archive + '.next', archive);
  for (const name of ['renderer.js', 'resources.cjs', 'index.html']) {
    fs.writeFileSync(path.join(shell, name), execFileSync('git', ['show', `${base}:desktop/${name}`]));
  }
  fs.rmSync(path.join(shell, 'draw-shortcut.js'));
  const upstream = path.join(upstreamResources, 'app.asar');
  await asar.createPackage(shell, upstream + '.next');
  fs.rmSync(upstream);
  fs.renameSync(upstream + '.next', upstream);
})().catch(error => { console.error(error); process.exitCode = 1; });
