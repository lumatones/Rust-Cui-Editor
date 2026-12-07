'use strict';
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testDir: './e2e',
    timeout: 30000,
    use: {
        baseURL: 'http://127.0.0.1:8777'
    },
    webServer: {
        command: 'node serve.js',
        url: 'http://127.0.0.1:8777/index.html',
        reuseExistingServer: true,
        timeout: 20000
    }
});
