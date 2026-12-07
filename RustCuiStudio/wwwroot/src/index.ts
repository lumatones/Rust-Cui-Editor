export * from './types/cui-ir';
export { hostApi } from './services/host-api';
export * as selection from './state/selection';
export { HistoryStore } from './state/store';
export * as dragResize from './canvas/drag-resize';
export * as layersTree from './panels/layers-tree';
export * as inspector from './panels/inspector';
export { runSmartImport } from './panels/import-modal';
export { validateExportedCode } from './panels/export-modal';
export * as prefabs from './prefabs/prefabs';

import { hostApi } from './services/host-api';
import * as selection from './state/selection';
import { HistoryStore } from './state/store';
import * as dragResize from './canvas/drag-resize';
import * as layersTree from './panels/layers-tree';
import * as inspector from './panels/inspector';
import { runSmartImport } from './panels/import-modal';
import { validateExportedCode } from './panels/export-modal';
import * as prefabs from './prefabs/prefabs';

if (typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__CuiModules = {
        hostApi,
        selection,
        HistoryStore,
        dragResize,
        layersTree,
        inspector,
        runSmartImport,
        validateExportedCode,
        prefabs
    };
}
