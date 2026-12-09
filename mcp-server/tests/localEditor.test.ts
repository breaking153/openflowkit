import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { startLocalEditor } from '../src/lib/localEditor.js';

it('serves and shares the local editor while keeping it inside the bundle', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'ofk-editor-'));
  const root = join(folder, 'editor');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), '<title>Local editor</title>');
  await writeFile(join(folder, 'outside.js'), 'outside');
  await symlink(join(folder, 'outside.js'), join(root, 'escape.js'));
  const editor = await startLocalEditor(root, 0);
  try {
    expect(editor).not.toBeNull();
    const origin = editor!.origin;
    expect(await (await fetch(origin)).text()).toContain('Local editor');
    expect((await fetch(`${origin}/escape.js`)).status).toBe(404);
    const guest = await startLocalEditor(root, Number(new URL(origin).port));
    expect(guest?.origin).toBe(origin);
    await guest?.stop();
    expect((await fetch(origin)).ok).toBe(true);
  } finally {
    await editor?.stop();
    await rm(folder, { recursive: true, force: true });
  }
});
