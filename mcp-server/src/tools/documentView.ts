import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { findAgentOp, runAgentOp } from '../lib/agent.js';
import { clientShowsApps, MAX_CARD_SVG_BYTES, PREVIEW_TOOL_META, VIEWER_TOOL_META } from '../lib/card.js';
import { NOT_PAIRED } from '../lib/bridge.js';
import { toolError } from '../lib/errors.js';
import { loadFileCapabilities } from '../lib/fileCapabilities.js';
import { openUrl } from '../lib/openLink.js';
import type { OpToolDeps } from './ops.js';

const pageIdField = z.string().min(1);
const themeField = z.enum(['light', 'dark']).default('light');
const PRELOAD_PAGES = 4;
const PRELOAD_BYTES = 768 * 1024;

type Mode = 'file' | 'live';
type Page = { pageId: string; name: string; nodes: number; connectors: number };
type DocumentView = {
  documentId: string; name: string; mode: Mode; pageId: string; pages: readonly Page[];
  run(op: string, input: Record<string, unknown>, pageId?: string): Promise<unknown>;
};

async function documentView(deps: OpToolDeps, documentId?: string, mode?: Mode): Promise<DocumentView> {
  if (mode === 'live' || (!documentId && mode !== 'file')) {
    if (!deps.bridge.connected) await deps.bridge.retryPort();
    const health = deps.bridge.health();
    if (health.connected && health.documentId) {
      const id = health.documentId;
      if (documentId && documentId !== id) throw new Error('The paired editor is showing another document. Show it again to refresh the card.');
      return {
        documentId: id, name: health.documentName ?? 'OpenFlowKit', mode: 'live',
        pageId: health.pageId ?? health.pages[0]?.pageId ?? '', pages: health.pages,
        async run(op, input, pageId) {
          if (deps.bridge.health().documentId !== id) throw new Error('The paired editor is showing another document.');
          return deps.bridge.call(op, input, pageId);
        },
      };
    }
    if (mode === 'live') throw new Error(NOT_PAIRED);
  }
  const file = documentId ? deps.store.get(documentId) : deps.store.latest();
  if (!file) throw new Error(NOT_PAIRED);
  return {
    documentId: file.id, name: file.name, mode: 'file', pageId: file.pages[0]?.id ?? '',
    pages: file.pages.map(({ id, name, nodes, connectors }) => ({ pageId: id, name, nodes: nodes.length, connectors: connectors.length })),
    async run(op, input, pageId = file.pages[0]?.id ?? '') {
      const result = await runAgentOp(findAgentOp(op)!, input, { document: file, pageId, capabilities: await loadFileCapabilities() });
      return result.output;
    },
  };
}

function requirePage(view: DocumentView, pageId: string): Page {
  const page = view.pages.find((entry) => entry.pageId === pageId);
  if (!page) throw new Error(`Page "${pageId}" is unavailable. Show the document again to refresh its page list.`);
  return page;
}

async function pagePreview(view: DocumentView, page: Page, theme: 'light' | 'dark') {
  const { pageId, name, nodes, connectors } = page;
  if (nodes + connectors === 0) return { pageId, title: name, nodes, connectors, noPreview: 'This page is empty.' };
  const outline = await view.run('get_document', {}, pageId) as { nodes: { id: string; kind: string; parentId: string | null }[] };
  const roots = outline.nodes.filter(({ parentId }) => parentId === null);
  let link: string | null = null;
  if (roots.length === 1 && roots[0]?.kind === 'frame') {
    try {
      const read = await view.run('get_diagram', { frameId: roots[0].id, pageId }, pageId) as { dsl?: string; edited?: boolean; revision?: string | null };
      if (read.dsl && read.revision && read.edited === false) link = openUrl(read.dsl);
    } catch { /* A hand-drawn frame can still be previewed. */ }
  }
  const counts = { pageId, title: name, nodes: outline.nodes.length - roots.filter(({ kind }) => kind === 'frame').length, connectors, openUrl: link };
  try {
    const exported = await view.run('export', { format: 'svg', scope: 'page', theme }, pageId) as { files: { text?: string }[] };
    const svg = exported.files[0]?.text;
    if (svg && Buffer.byteLength(svg) <= MAX_CARD_SVG_BYTES) return { ...counts, svg };
  } catch { /* Keep the page selectable when the host cannot export a preview. */ }
  return { ...counts, noPreview: 'This page preview is unavailable or too large. Open the editable document to view it.' };
}

export function registerDocumentView(server: McpServer, deps: OpToolDeps): void {
  server.registerTool('show_document', {
    title: 'Show document pages',
    description: 'Show an interactive card with a page selector for an OpenFlowKit document. Call after drawing or opening a multi-page document. Pass documentId for a file-mode document, or omit it for the paired editor.',
    inputSchema: { documentId: z.string().min(1).optional(), pageId: pageIdField.optional(), theme: themeField },
    annotations: { readOnlyHint: true },
    _meta: VIEWER_TOOL_META,
  }, async ({ documentId, pageId, theme }) => {
    try {
      const view = await documentView(deps, documentId);
      const first = requirePage(view, pageId ?? view.pageId);
      const summary = { documentId: view.documentId, mode: view.mode, title: view.name, pageId: first.pageId, pages: view.pages };
      const content = [{ type: 'text' as const, text: JSON.stringify(summary) }];
      if (!clientShowsApps(server.server.getClientCapabilities())) return { content };
      const previews = [];
      let bytes = 0;
      for (const page of [first, ...view.pages.filter(({ pageId }) => pageId !== first.pageId)].slice(0, PRELOAD_PAGES)) {
        const preview = await pagePreview(view, page, theme);
        const size = Buffer.byteLength(JSON.stringify(preview));
        if (previews.length && bytes + size > PRELOAD_BYTES) break;
        previews.push(preview);
        bytes += size;
      }
      return { content, structuredContent: { ...summary, theme, previews } };
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  });

  const preview = server.registerTool('preview_document_page', {
    title: 'Preview a document page',
    description: 'Load the selected page of an open document for the interactive viewer.',
    inputSchema: { documentId: z.string().min(1), mode: z.enum(['file', 'live']), pageId: pageIdField, theme: themeField },
    annotations: { readOnlyHint: true },
    _meta: PREVIEW_TOOL_META,
  }, async ({ documentId, mode, pageId, theme }) => {
    try {
      const view = await documentView(deps, documentId, mode);
      const page = requirePage(view, pageId);
      return { content: [], structuredContent: await pagePreview(view, page, theme) };
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  });
  const previous = server.server.oninitialized;
  server.server.oninitialized = () => {
    previous?.();
    if (!clientShowsApps(server.server.getClientCapabilities())) preview.disable();
  };
}
