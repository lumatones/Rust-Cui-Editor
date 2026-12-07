import type { CuiNode } from '../types/cui-ir';

export interface HistoryEntry {
    label: string;
    snapshot: string;
    selectedId: string | null;
    timestamp: number;
}

export class HistoryStore {
    private undoStack: HistoryEntry[] = [];
    private redoStack: HistoryEntry[] = [];
    private readonly maxEntries: number;

    constructor(maxEntries = 60) {
        this.maxEntries = maxEntries;
    }

    push(label: string, roots: CuiNode[], selectedId: string | null): void {
        const snapshot = JSON.stringify(roots);
        const top = this.undoStack[this.undoStack.length - 1];
        if (top && top.snapshot === snapshot) return;

        this.undoStack.push({
            label,
            snapshot,
            selectedId,
            timestamp: Date.now()
        });
        if (this.undoStack.length > this.maxEntries) {
            this.undoStack.shift();
        }
        this.redoStack = [];
    }

    canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    undo(currentRoots: CuiNode[], currentSelectedId: string | null): HistoryEntry | null {
        const prev = this.undoStack.pop();
        if (!prev) return null;
        this.redoStack.push({
            label: prev.label,
            snapshot: JSON.stringify(currentRoots),
            selectedId: currentSelectedId,
            timestamp: Date.now()
        });
        return prev;
    }

    redo(currentRoots: CuiNode[], currentSelectedId: string | null): HistoryEntry | null {
        const next = this.redoStack.pop();
        if (!next) return null;
        this.undoStack.push({
            label: next.label,
            snapshot: JSON.stringify(currentRoots),
            selectedId: currentSelectedId,
            timestamp: Date.now()
        });
        return next;
    }

    clear(): void {
        this.undoStack = [];
        this.redoStack = [];
    }
}
