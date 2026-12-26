import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function device(fetch) {
  const values = new Map();
  const ctx = vm.createContext({
    crypto, atob, btoa, File, TextEncoder, TextDecoder, fetch, setTimeout, clearTimeout,
    localStorage: {
      getItem: k => values.get(k) ?? null,
      setItem: (k, v) => values.set(k, v),
      removeItem: k => values.delete(k)
    }
  });
  ctx.window = ctx;
  for (const name of ['vault', 'storage', 'calendar', 'sync', 'backup']) {
    vm.runInContext(readFileSync(new URL('../js/' + name + '.js', import.meta.url), 'utf8'), ctx);
  }
  return ctx.TC;
}

test('même base64 que les sauvegardes existantes, même entre deux blocs', () => {
  const { vault } = device();
  for (const size of [0, 1, 2, 3, 12287, 12288, 12289, 150000, 1048577]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
    assert.equal(vault.bytesToBase64(bytes.buffer), Buffer.from(bytes).toString('base64'));
  }
});

test('gros journal, coffre local, sauvegarde et liaison d’un second appareil', async () => {
  let remote;
  const fakeGitHub = async (url, opts) => {
    if (url.endsWith('/user')) return Response.json({ login: 'demo' });
    if (url.endsWith('/git/blobs/abc')) return Response.json({ content: remote });
    if (!url.includes('/contents/')) return Response.json({});
    if (opts.method === 'PUT') {
      remote = JSON.parse(opts.body).content;
      return Response.json({});
    }
    if (opts.headers.Accept !== 'application/vnd.github.object+json') {
      return Response.json({ message: 'format invalide pour un gros fichier' }, { status: 403 });
    }
    if (!remote) return new Response(null, { status: 404 });
    return Response.json({ sha: 'abc', encoding: 'none', content: '' });
  };
  const a = device(fakeGitHub);
  await a.vault.setup('123456');
  const day = '2026-01-03';
  const note = 'Entrée 📈 '.repeat(96000);
  await a.storage.save(day, { pnl: 1, note });
  a.storage.lock();
  assert.ok((await a.storage.loadAll())[day].note === note);
  const file = await a.backup.createEncrypted(await a.storage.exportAll(), 'test sauvegarde');
  const restored = await a.backup.readEncrypted(a.backup.parseBackup(await file.text()), 'test sauvegarde');
  assert.ok(restored[day].note === note);
  await a.sync.setup('github_pat_' + '0'.repeat(30));
  assert.ok(remote.length > 1024 * 1024);
  const b = device(fakeGitHub);
  await b.vault.setup('654321');
  await b.sync.link(a.sync.pairingCode());
  assert.ok((await b.storage.loadAll())[day].note === note);
});
