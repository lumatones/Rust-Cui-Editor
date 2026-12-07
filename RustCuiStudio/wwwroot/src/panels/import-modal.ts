import { hostApi } from '../services/host-api';
import type { ImportResult } from '../types/cui-ir';

export interface ImporterFacade {
    importFromText(text: string): ImportResult;
    importFromRustJson(jsonText: string): ImportResult;
}

let workerSeq = 0;

export function runImportInWorker(sourceText: string, jsImporter: ImporterFacade): Promise<ImportResult> {
    if (typeof Worker === 'undefined') {
        return Promise.resolve(jsImporter.importFromText(sourceText));
    }
    return new Promise((resolve) => {
        try {
            const worker = new Worker('js/import-worker.js');
            const id = ++workerSeq;
            const timer = setTimeout(() => {
                worker.terminate();
                resolve(jsImporter.importFromText(sourceText));
            }, 8000);
            worker.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; result?: ImportResult }>) => {
                if (!ev.data || ev.data.id !== id) return;
                clearTimeout(timer);
                worker.terminate();
                if (ev.data.ok && ev.data.result) {
                    resolve(ev.data.result);
                } else {
                    resolve(jsImporter.importFromText(sourceText));
                }
            };
            worker.onerror = () => {
                clearTimeout(timer);
                worker.terminate();
                resolve(jsImporter.importFromText(sourceText));
            };
            worker.postMessage({ id, type: 'import', text: sourceText });
        } catch {
            resolve(jsImporter.importFromText(sourceText));
        }
    });
}

export async function runSmartImport(
    sourceText: string,
    jsImporter: ImporterFacade
): Promise<ImportResult> {
    if (hostApi.hasHostBridge() && !sourceText.trimStart().startsWith('[') && !sourceText.trimStart().startsWith('{')) {
        try {
            const roslyn = await hostApi.importCSharpRoslyn(sourceText);
            if (roslyn && Array.isArray(roslyn.elements) && roslyn.elements.length > 0) {
                const converted = jsImporter.importFromRustJson(JSON.stringify(roslyn.elements));
                converted.format = 'roslyn';
                converted.pluginName = roslyn.pluginName || converted.pluginName;
                converted.chatCommand = roslyn.chatCommand || converted.chatCommand;
                converted.warnings = [...(roslyn.warnings || []), ...(converted.warnings || [])];
                return converted;
            }
        } catch {
            // Fall back to JS importer
        }
    }
    return runImportInWorker(sourceText, jsImporter);
}
