import type { CuiNode } from '../types/cui-ir';

export interface SelectionState {
    selectedId: string | null;
    selectedIds: string[];
}

export function selectSingle(state: SelectionState, id: string | null): void {
    state.selectedId = id;
    state.selectedIds = id ? [id] : [];
}

export function toggleSelect(state: SelectionState, id: string): void {
    if (!id) return;
    const idx = state.selectedIds.indexOf(id);
    if (idx >= 0) {
        state.selectedIds.splice(idx, 1);
        state.selectedId = state.selectedIds[state.selectedIds.length - 1] ?? null;
    } else {
        state.selectedIds.push(id);
        state.selectedId = id;
    }
}

export function clearSelection(state: SelectionState): void {
    state.selectedId = null;
    state.selectedIds = [];
}

export function findNodeById(roots: CuiNode[], id: string | null): CuiNode | null {
    if (!id) return null;
    for (const r of roots) {
        if (r.id === id) return r;
        const found = findNodeById(r.children || [], id);
        if (found) return found;
    }
    return null;
}

export function getSelectedNodes(roots: CuiNode[], state: SelectionState): CuiNode[] {
    const out: CuiNode[] = [];
    for (const id of state.selectedIds) {
        const node = findNodeById(roots, id);
        if (node) out.push(node);
    }
    return out;
}
