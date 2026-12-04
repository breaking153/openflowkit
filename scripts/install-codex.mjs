import { spawn } from 'node:child_process';
import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../skills/openflowkit', import.meta.url));
const input = '$openflowkit';
const digits = [...'1234567890'];
const desktopPrompt = `---\ndescription: Draw a diagram or apply comments on the paired OpenFlowKit canvas.\n---\n${input}\n`;

async function installSkill(destination) {
  const personalSkill = join(homedir(), '.agents', 'skills', 'openflowkit');
  const source = await readFile(join(skill, 'SKILL.md'), 'utf8');
  let found = false;
  for (const path of [destination, personalSkill]) {
    const exists = await lstat(path).catch((error) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!exists) continue;
    const installed = await readFile(join(path, 'SKILL.md'), 'utf8').catch(() => null);
    if (installed !== source) throw new Error(`An existing OpenFlowKit skill needs review at ${path}.`);
    found = true;
  }
  if (found) return;
  await mkdir(dirname(destination), { recursive: true });
  await symlink(skill, destination, 'junction');
}

async function installDesktopPrompt(directory) {
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'openflowkit.md');
  try {
    await writeFile(path, desktopPrompt, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (await readFile(path, 'utf8') === desktopPrompt) return true;
    console.warn(`Found a custom OpenFlowKit prompt at ${path}. It remains in use.`);
    return false;
  }
}

async function install() {
  const codex = spawn('codex', ['app-server', '--listen', 'stdio://'], { stdio: ['pipe', 'pipe', 'ignore'] });
  let failure;
  codex.on('error', (error) => { failure = error; });
  codex.stdin.on('error', (error) => { failure ??= error; });
  const output = createInterface({ input: codex.stdout });
  const replies = output[Symbol.asyncIterator]();
  const timeout = setTimeout(() => codex.kill(), 20_000);
  let nextId = 0;
  const send = (message) => codex.stdin.write(`${JSON.stringify(message)}\n`);

  async function request(method, params) {
    const id = ++nextId;
    send({ id, method, params });
    for (;;) {
      const { value, done } = await replies.next();
      if (done) throw failure ?? new Error(`Codex closed the connection during ${method}.`);
      const reply = JSON.parse(value);
      if (reply.id !== id) continue;
      if (reply.error) throw new Error(`${method} failed. ${reply.error.message}`);
      return reply.result;
    }
  }

  try {
    await request('initialize', { clientInfo: { name: 'openflowkit-install', version: '1.0.0' } });
    send({ method: 'initialized' });
    const { config, layers } = await request('config/read', { includeLayers: true });
    const user = layers?.find(({ name }) => name.type === 'user' && name.profile == null);
    if (!user) throw new Error('Codex did not report its user configuration.');

    const configuredMcp = config.mcp_servers?.openflowkit ?? user.config.mcp_servers?.openflowkit;
    if (configuredMcp?.enabled === false) throw new Error('The OpenFlowKit MCP server is disabled in Codex.');
    const presets = { ...user.config.tui?.presets, ...config.tui?.presets };
    const existing = digits.find((digit) => presets[digit]?.input?.trim() === input);
    const slot = existing ?? digits.find((digit) => !Object.hasOwn(presets, digit));
    const edits = [];
    if (!configuredMcp) {
      edits.push({ keyPath: 'mcp_servers.openflowkit', value: { command: 'npx', args: ['-y', 'openflowkit', 'mcp'] }, mergeStrategy: 'upsert' });
    }
    if (slot && !existing) {
      edits.push({ keyPath: `tui.presets.${slot}`, value: { label: 'OpenFlowKit', input }, mergeStrategy: 'upsert' });
    }

    const configDir = dirname(user.name.file);
    await installSkill(join(configDir, 'skills', 'openflowkit'));
    if (edits.length) {
      const write = await request('config/batchWrite', { edits, filePath: user.name.file, expectedVersion: user.version });
      if (write.status !== 'ok') throw new Error('Codex reports an override of the OpenFlowKit configuration.');
    }
    const promptInstalled = await installDesktopPrompt(join(configDir, 'prompts'));
    console.log(promptInstalled ? 'Codex Desktop  /prompts:openflowkit' : `Codex Desktop  ${input}`);
    console.log(slot ? `Codex CLI      /presets → ${slot}` : `Codex CLI      ${input} (all /presets slots are occupied)`);
  } finally {
    clearTimeout(timeout);
    output.close();
    codex.stdin.end();
    codex.kill();
  }
}

await install().catch((error) => {
  console.error(`OpenFlowKit setup failed. ${error.message}`);
  process.exitCode = 1;
});
