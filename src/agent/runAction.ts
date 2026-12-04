import { applyDocumentCommand } from '@/opencanvas/domain/commands/execute';
import type { SceneDocumentV1 } from '@/opencanvas/domain/document/types';
import type { AgentOp, OpContext, OpOutcome } from './ops/types';

/**
 * Validated input in, one reversible command (or none) plus a JSON-safe output
 * out. Hosts that own a history commit the command themselves; file hosts
 * apply it with runAgentOp.
 */
export async function resolveAgentOpCommand<Input, Output>(
  op: AgentOp<Input, Output>,
  rawInput: unknown,
  context: OpContext
): Promise<OpOutcome<Output>> {
  const input = op.schema.parse(rawInput ?? {});
  // The raw input: a transport's own pageId (one the op's schema does not take) still says the page was named.
  return op.run(input, { ...context, pageId: pageHolding(context, rawInput) });
}

/**
 * Without a named page, an op can find a frame or node on another page if exactly one page holds it.
 * DSL copies and C4 views can share ids. When an agent names a page, a missing target fails on that page.
 */
export function pageHolding({ document, pageId }: OpContext, input: unknown): string {
  const { frameId, nodeId, pageId: named } = (input ?? {}) as { frameId?: unknown; nodeId?: unknown; pageId?: unknown };
  const id = typeof frameId === 'string' ? frameId : typeof nodeId === 'string' ? nodeId : null;
  if (id === null || typeof named === 'string') return pageId;
  const holders = document.pages.filter((page) => page.nodes.some((node) => node.id === id));
  if (holders.some((page) => page.id === pageId)) return pageId;
  if (typeof frameId === 'string' && holders.length > 1) throw new Error(`Frame "${frameId}" is on more than one page. Pass its pageId.`);
  return holders.length === 1 ? holders[0]!.id : pageId;
}

export interface RunOpResult {
  readonly document: SceneDocumentV1;
  readonly changed: boolean;
  readonly output: unknown;
}

/** Apply an op straight to a document — the file/offline path. */
export async function runAgentOp(
  op: AgentOp<unknown, unknown>,
  rawInput: unknown,
  context: OpContext
): Promise<RunOpResult> {
  const { command, threads, output, report } = await resolveAgentOpCommand(op, rawInput, context);
  if (threads) {
    const next = threads(context.document);
    return { document: next, changed: next !== context.document, output: report ? report(next) : output };
  }
  if (!command) return { document: context.document, changed: false, output };
  return { document: applyDocumentCommand(context.document, command).document, changed: true, output };
}
