import type { CuiNode } from '../types/cui-ir';

export function applyPropertyPath(node: CuiNode, path: string, value: string | number | boolean): void {
    const parts = path.split('.');
    let cur: Record<string, unknown> = node as unknown as Record<string, unknown>;
    for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        if (!cur[key] || typeof cur[key] !== 'object') {
            cur[key] = {};
        }
        cur = cur[key] as Record<string, unknown>;
    }
    cur[parts[parts.length - 1]] = value;
}

export function readPropertyPath(node: CuiNode, path: string): unknown {
    const parts = path.split('.');
    let cur: unknown = node;
    for (const key of parts) {
        if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
        cur = (cur as Record<string, unknown>)[key];
    }
    return cur;
}
