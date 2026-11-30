/**
 * Reserved native tool names.
 *
 * Clients cannot define a custom tool whose name collides, on the wire (i.e.
 * after `customTools.prefix` is applied), with one of Lumo's native tools.
 * Otherwise lumo-tamer couldn't distinguish a native SSE tool call from the
 * client's own custom tool of the same name, and the custom tool call would
 * be silently swallowed.
 */

import type { ToolName } from '../../lumo-client/types.js';
import { getToolName } from './prefix.js';

/**
 * `ToolName` (upstream, packages/lumo/src/types-api.ts) is a type - erased at
 * runtime - so the set of reserved names has to be re-listed here as a plain
 * value; there's no exported upstream runtime array to import instead.
 *
 * Listing every name as a key (rather than a plain string[] literal) turns
 * that re-listing into a compile-time exhaustiveness check: TypeScript
 * requires every `ToolName` member as a key here and rejects unknown ones,
 * so if upstream ever adds/removes a tool, this fails to compile instead of
 * silently drifting out of sync.
 */
const ALL_TOOL_NAMES_BY_KEY: Record<ToolName, true> = {
  proton_info: true,
  web_search: true,
  weather: true,
  stock: true,
  cryptocurrency: true,
  generate_image: true,
  describe_image: true,
  edit_image: true,
};

/** All native tool names reserved by Proton's backend, regardless of which ones lumo-tamer currently advertises. */
export const RESERVED_TOOL_NAMES: readonly ToolName[] = Object.keys(ALL_TOOL_NAMES_BY_KEY) as ToolName[];

const RESERVED_SET = new Set<string>(RESERVED_TOOL_NAMES);

/**
 * Find the first tool in `tools` whose effective wire name - the name as
 * sent to Lumo after `prefix` is applied, matching `applyToolPrefix`'s own
 * concatenation (`${prefix}${name}`) - collides with a reserved native tool
 * name. Returns the colliding wire name, or undefined if there's no collision.
 */
export function findReservedToolNameCollision(tools: unknown[] | undefined, prefix: string): string | undefined {
  if (!tools) return undefined;
  for (const tool of tools) {
    const name = getToolName(tool);
    if (!name) continue;
    const effectiveName = prefix ? `${prefix}${name}` : name;
    if (RESERVED_SET.has(effectiveName)) return effectiveName;
  }
  return undefined;
}
