export interface HostDialogSaveRequest {
    defaultName?: string;
    filter?: string;
    content: string;
}

export interface HostDialogResult {
    ok: boolean;
    cancelled?: boolean;
    path?: string;
    fileName?: string;
    content?: string;
    base64?: string;
}

export interface ValidateDiagnostic {
    severity: string;
    line: number;
    column: number;
    id: string;
    message: string;
}

export interface ValidateResponse {
    ok: boolean;
    diagnostics: ValidateDiagnostic[];
}

export interface RoslynImportResponse {
    format: string;
    pluginName: string;
    chatCommand: string;
    elements: unknown[];
    warnings: string[];
}

export function getSessionToken(): string {
    if (typeof document === 'undefined') return '';
    const meta = document.querySelector('meta[name="session-token"]');
    return meta ? (meta.getAttribute('content') || '') : '';
}

export function hasHostBridge(): boolean {
    return getSessionToken().length > 0;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
    const token = getSessionToken();
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'X-Session-Token': token } : {})
        },
        body: JSON.stringify(body)
    });
    if (!res.ok) {
        throw new Error(`Host API ${url} returned ${res.status}`);
    }
    return (await res.json()) as T;
}

async function getJson<T>(url: string): Promise<T> {
    const token = getSessionToken();
    const res = await fetch(url, {
        method: 'GET',
        headers: token ? { 'X-Session-Token': token } : {}
    });
    if (!res.ok) {
        throw new Error(`Host API ${url} returned ${res.status}`);
    }
    return (await res.json()) as T;
}

export const hostApi = {
    getSessionToken,
    hasHostBridge,
    saveFile: (req: HostDialogSaveRequest) => postJson<HostDialogResult>('/api/dialog/save', req),
    openFile: (filter?: string) => postJson<HostDialogResult>('/api/dialog/open', { filter }),
    openImage: () => postJson<HostDialogResult>('/api/dialog/open-image', {}),
    copyToClipboard: (text: string) => postJson<{ ok: boolean }>('/api/clipboard', { text }),
    importCSharpRoslyn: (code: string) => postJson<RoslynImportResponse>('/api/import/csharp', { code }),
    validateCodegen: (code: string) => postJson<ValidateResponse>('/api/codegen/validate', { code }),
    getInitialProject: () => getJson<{ hasProject: boolean; fileName?: string; content?: string }>('/api/initial-project'),
    heartbeat: () => getJson<{ ok: boolean }>('/api/heartbeat')
};
