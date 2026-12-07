// Global window surface shared by the editor's plain-script modules.
// (checkJs uses `any` here for now; stricter interfaces come with the TS migration.)
declare global {
    interface Window {
        CuiModel: any;
        CuiCodegen: any;
        CuiAnalyzer: any;
        CuiImporter: any;
        CuiRenderer: any;
        CuiIcons: any;
        CuiPublications: any;
        RUST_ITEMS: any[];
        RUST_ASSETS: any;
    }
}

export {};
