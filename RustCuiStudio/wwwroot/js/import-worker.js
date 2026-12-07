'use strict';

// Web Worker for offloading heavy C# / JSON CUI parsing and layout analysis
// off the main UI thread. Compatible with standard browser Worker API.
importScripts('cui-model.js', 'cui-importer.js', 'cui-analyzer.js');

self.onmessage = function (ev) {
    const msg = ev.data || {};
    const id = msg.id;
    try {
        if (msg.type === 'import') {
            const result = self.CuiImporter.importFromText(String(msg.text || ''));
            self.postMessage({ id, ok: true, result });
            return;
        }
        if (msg.type === 'analyze') {
            const result = self.CuiAnalyzer.analyze(msg.roots || []);
            self.postMessage({ id, ok: true, result });
            return;
        }
        self.postMessage({ id, ok: false, error: 'Unknown worker message type' });
    } catch (err) {
        self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
    }
};
