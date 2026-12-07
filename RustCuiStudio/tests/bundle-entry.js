// esbuild entry point — bundles the editor's plain scripts into wwwroot/dist/bundle.js.
// Import order must match the <script> order in wwwroot/index.html.
import '../wwwroot/data/rust-items.js';
import '../wwwroot/data/rust-assets.js';
import '../wwwroot/js/icons.js';
import '../wwwroot/src/index.ts';
import '../wwwroot/js/cui-model.js';
import '../wwwroot/js/cui-analyzer.js';
import '../wwwroot/js/cui-codegen.js';
import '../wwwroot/js/cui-importer.js';
import '../wwwroot/js/cui-renderer.js';
import '../wwwroot/js/publications.js';
import '../wwwroot/js/app.js';
