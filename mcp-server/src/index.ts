#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { fileURLToPath } from 'node:url';
import { createServerWithDeps } from './server.js';
import { startLocalEditor } from './lib/localEditor.js';

async function main(): Promise<void> {
  const port = Number.parseInt(process.env.OPENFLOWKIT_BRIDGE_PORT ?? '', 10) || 43119;
  const editor = process.env.APP_ORIGIN ? null : await startLocalEditor(
    fileURLToPath(new URL('./editor/', import.meta.url)), port < 65535 ? port + 1 : 0,
  ).catch((error: unknown) => { console.error('openflowkit: local editor unavailable:', error); return null; });
  const appOrigin = process.env.APP_ORIGIN || editor?.origin || null;
  const { server, bridge } = createServerWithDeps({ port, appOrigin });
  try {
    const port = await bridge.start();
    // stderr only — stdout is the MCP protocol channel.
    if (bridge.status().state === 'shared') {
      console.error(`openflowkit: another OpenFlowKit MCP server owns port ${port}; this one draws on its canvas through it.`);
    } else {
      console.error(`openflowkit: local bridge listening on http://127.0.0.1:${port}`);
      if (appOrigin) console.error(`openflowkit: pair a tab at ${appOrigin.replace(/\/+$/, '')}/#/connect (press Connect).`);
    }
  } catch (error) {
    console.error(`openflowkit: ${bridge.unpairedReason ?? `live bridge unavailable (${error instanceof Error ? error.message : String(error)}). File mode still works.`}`);
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // The client closing stdin is the end of the session: answer what was asked, then free the bridge port
  // rather than linger as an orphan that keeps it (and refuses the next server's editor).
  const exit = () => { void Promise.all([bridge.stop(), editor?.stop()]).finally(() => process.exit(0)); };
  // Requests still being answered: a piped one-shot session (`printf … | openflowkit-mcp`) ends stdin first.
  let inFlight = 0;
  let closing = false;
  const receive = transport.onmessage!;
  transport.onmessage = (message) => { if ('method' in message && 'id' in message) inFlight += 1; receive(message); };
  const send = transport.send.bind(transport);
  transport.send = async (message) => {
    await send(message);
    if (!('method' in message) && 'id' in message) inFlight -= 1;
    if (closing && inFlight <= 0) exit();
  };
  const drain = () => { if (closing) return; closing = true; if (inFlight <= 0) exit(); };
  process.stdin.once('end', drain);
  process.stdin.once('close', drain);
}

main().catch((error) => {
  console.error('openflowkit-mcp failed to start:', error);
  process.exit(1);
});
