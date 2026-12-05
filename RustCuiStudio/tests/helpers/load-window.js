'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');

const MODULES = [
    'js/cui-model.js',
    'js/cui-analyzer.js',
    'js/cui-codegen.js',
    'js/cui-importer.js'
];

/**
 * The editor modules attach themselves to `window` and never touch the DOM at load
 * time, so they can be loaded into a bare VM context for testing.
 */
function loadWindow() {
    const sandbox = {
        window: {},
        console,
        URLSearchParams,
        setTimeout,
        clearTimeout
    };

    vm.createContext(sandbox);

    for (const file of MODULES) {
        const code = fs.readFileSync(path.join(ROOT, 'wwwroot', file), 'utf8');
        vm.runInContext(code, sandbox, { filename: file });
    }

    return sandbox.window;
}

module.exports = { loadWindow, ROOT };
