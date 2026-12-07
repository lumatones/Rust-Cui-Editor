import type { CuiNode } from '../types/cui-ir';

export interface FlatLayerRow {
    node: CuiNode;
    depth: number;
    hasChildren: boolean;
}

export function flattenVisibleTree(
    roots: CuiNode[],
    collapsedIds: Set<string>,
    filterQuery = '',
    depth = 0,
    out: FlatLayerRow[] = []
): FlatLayerRow[] {
    const q = filterQuery.trim().toLowerCase();
    for (const node of roots) {
        const children = node.children || [];
        const matches = !q || node.name.toLowerCase().includes(q) || (node.type || '').toLowerCase().includes(q);
        if (matches) {
            out.push({ node, depth, hasChildren: children.length > 0 });
        }
        if (children.length > 0 && (!collapsedIds.has(node.id) || q.length > 0)) {
            flattenVisibleTree(children, collapsedIds, filterQuery, depth + 1, out);
        }
    }
    return out;
}
