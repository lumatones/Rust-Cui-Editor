import { hostApi, type ValidateResponse } from '../services/host-api';

export async function validateExportedCode(code: string): Promise<ValidateResponse> {
    if (!hostApi.hasHostBridge()) {
        return {
            ok: true,
            diagnostics: [
                {
                    severity: 'Info',
                    line: 0,
                    column: 0,
                    id: 'OFFLINE',
                    message: 'Компиляционная проверка доступна только в настольном окне Rust CUI Studio.'
                }
            ]
        };
    }
    return hostApi.validateCodegen(code);
}
