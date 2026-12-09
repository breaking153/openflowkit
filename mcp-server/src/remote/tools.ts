// The tools a remote (HTTP, no login, stores nothing) server may expose: pure functions of their input.
// No file system, no bridge, no document store. Keep this list short on purpose.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DSL_FAMILIES, grammarSection } from '../lib/agent.js';
import { loadGrammar } from '../lib/fileCapabilities.js';
import { stableForPicture } from '../cliCommands.js';
import { DEFAULT_DEADLINE_MS, renderCheck, withDeadline, type LayoutPortLike } from './render.js';
import { exportSvg } from '../lib/svgBeside.js';
import { diagramCard, VIEWER_TOOL_META } from '../lib/card.js';
import { toolError } from '../lib/errors.js';

export const MAX_SOURCE_BYTES = 100 * 1024;

export interface RemoteToolOptions {
  readonly appOrigin: string;
  /** Per-render deadline; default 15 s. */
  readonly deadlineMs?: number;
  /** The layout engine for the first view; default the headless ELK. Tests inject a slow one. */
  readonly layout?: LayoutPortLike;
}

export function registerRemoteTools(server: McpServer, { appOrigin, deadlineMs = DEFAULT_DEADLINE_MS, layout }: RemoteToolOptions): void {
  server.registerTool('render_diagram', {
    title: 'Draw a diagram',
    description:
      'Draw a diagram from OpenFlow DSL or Mermaid and show it inline. Pass `source` (flowchart, architecture, sequence, ' +
      'state, ER and more; call get_syntax first if you are unsure of the DSL). Returns the picture plus the canonical DSL ' +
      '(edit it and call again to revise) and a link that opens it in the editor. Each call previews one view. ' +
      'For separate diagrams, call once per view. Invalid source returns diagnostics with line numbers: fix and retry.',
    inputSchema: {
      source: z.string().min(1).max(MAX_SOURCE_BYTES).describe('OpenFlow DSL or Mermaid, at most 100 KB.'),
      title: z.string().max(200).optional().describe('Diagram title.'),
      theme: z.enum(['light', 'dark']).optional().describe('Picture theme; default light.'),
    },
    // Draws a picture from its input; it stores nothing and reaches no other system.
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: VIEWER_TOOL_META,
  }, async ({ source, title, theme }): Promise<CallToolResult> => {
    try {
      if (Buffer.byteLength(source, 'utf8') > MAX_SOURCE_BYTES) return toolError('source is over 100 KB');
      const name = title?.trim() || 'Diagram';
      const checked = await withDeadline(deadlineMs, (signal) => renderCheck(source, name, { signal, ...(layout ? { elk: layout } : {}) }));
      if (checked.refused) return toolError(checked.refused);
      const diagnostics = checked.issues.map(({ severity, line, message }) => ({ severity, line, message }));
      const converted = checked.lint.converted;
      const drawn = checked.document?.pages[0]?.nodes.filter((node) => (node as { kind: string }).kind !== 'frame').length ?? 0;
      if (!checked.document || drawn === 0 || diagnostics.some(({ severity }) => severity === 'error')) {
        const lines = diagnostics.map((d) => `line ${d.line}: ${d.severity}: ${d.message}`);
        return {
          isError: true,
          content: [{ type: 'text', text: `${drawn === 0 && !lines.length ? 'Nothing was drawn' : 'The diagram has errors'}; fix the source and call again.\n${lines.join('\n')}` }],
          structuredContent: { title: name, diagnostics },
        };
      }
      const dsl = converted?.dsl ?? source;
      const still = stableForPicture(checked.document, source);
      const card = diagramCard({
        title: name, svg: await exportSvg(still, still.pages[0]!.id, theme ?? 'light'), dsl, appOrigin,
        nodes: drawn, // the frame is the canvas, not a shape
        connectors: still.pages[0]!.connectors.length, diagnostics,
        losses: (converted?.losses ?? []).map((loss) => `line ${loss.line}: not converted: ${loss.message}`),
      });
      const warnings = diagnostics.length + card.losses.length;
      // The model needs the DSL to revise the diagram and the editor URL to link to it.
      const notes = [...diagnostics.map((d) => `line ${d.line}: ${d.severity}: ${d.message}`), ...card.losses];
      const lines = [`${name}: ${card.nodes} nodes, ${card.connectors} connectors, ${warnings} warnings`, ...notes];
      if (card.openUrl) lines.push(`[Open in OpenFlowKit](${card.openUrl})`);
      const text = [...lines, '```', dsl.trimEnd(), '```'].join('\n');
      return { content: [{ type: 'text', text }], structuredContent: { ...card } };
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  });

  server.registerTool('get_syntax', {
    title: 'Read the DSL grammar',
    description: 'The OpenFlow DSL grammar, so you can write source for render_diagram. Pass a family (flowchart, architecture, sequence, state, erd, class, gitgraph, mindmap, chart, wireframe) for just that section.',
    inputSchema: {
      family: z.preprocess((value) => typeof value === 'string' ? value.trim().toLowerCase() : value, z.enum(DSL_FAMILIES))
        .optional().describe('One family’s section; omit for the full reference.'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ family }): Promise<CallToolResult> => ({
    content: [{ type: 'text', text: grammarSection(await loadGrammar(), family) }],
  }));
}
