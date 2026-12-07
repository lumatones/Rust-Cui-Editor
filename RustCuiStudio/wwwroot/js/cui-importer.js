// @ts-check
// Best-effort importer: pulls a CUI design out of an arbitrary Oxide .cs plugin
// (or our own generated code) and converts it into the editor's root node list.
window.CuiImporter = (() => {

    // Native CUI parent layers — shared with the model (source of truth).
    const CUI_LAYERS = (window.CuiModel && Array.isArray(window.CuiModel.CUI_LAYERS))
        ? window.CuiModel.CUI_LAYERS
        : ['Overall', 'Overlay', 'OverlayNonScaled', 'Hud', 'Hud.Menu', 'Under', 'UnderNonScaled', 'Inventory', 'Crafting', 'Contacts', 'Clans', 'TechTree', 'Map'];

    // ── Low-level helpers ─────────────────────────────────────────────
    function extractBalanced(str, openIndex) {
        const open = str[openIndex];
        const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : '}';
        let depth = 0;
        let i = openIndex;
        let inStr = false;
        for (; i < str.length; i++) {
            const ch = str[i];
            if (inStr) {
                if (ch === '\\') { i++; continue; }
                if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; continue; }
            if (ch === '/' && str[i + 1] === '/') {
                i = str.indexOf('\n', i + 2);
                if (i < 0) return null;
                continue;
            }
            if (ch === '/' && str[i + 1] === '*') {
                i = str.indexOf('*/', i + 2);
                if (i < 0) return null;
                i++;
                continue;
            }
            if (ch === open) depth++;
            else if (ch === close) { depth--; if (depth === 0) return str.slice(openIndex, i + 1); }
        }
        return null;
    }

    function unescapeCsString(s) {
        if (s === null || s === undefined) return '';
        return String(s)
            .replace(/\\r/g, '')
            .replace(/\\n/g, '\n')
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, '\\');
    }

    function extractString(raw) {
        if (!raw) return '';
        const m = raw.match(/"((?:\\.|[^"\\])*)"/);
        if (!m) return '';
        return unescapeCsString(m[1]);
    }

    function splitTopLevel(s) {
        const items = [];
        let depth = 0;
        let cur = '';
        let inStr = false;
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (inStr) {
                cur += ch;
                if (ch === '\\') { cur += s[++i] || ''; continue; }
                if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; cur += ch; continue; }
            if (ch === '{' || ch === '(' || ch === '[') { depth++; cur += ch; continue; }
            if (ch === '}' || ch === ')' || ch === ']') { depth--; cur += ch; continue; }
            if (ch === ',' && depth === 0) { if (cur.trim()) items.push(cur.trim()); cur = ''; continue; }
            cur += ch;
        }
        if (cur.trim()) items.push(cur.trim());
        return items;
    }

    function indexOfTopLevelEquals(item) {
        let depth = 0;
        let inStr = false;
        for (let i = 0; i < item.length; i++) {
            const ch = item[i];
            if (inStr) {
                if (ch === '\\') { i++; continue; }
                if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; continue; }
            if (ch === '{' || ch === '(' || ch === '[') { depth++; continue; }
            if (ch === '}' || ch === ')' || ch === ']') { depth--; continue; }
            if (depth === 0 && ch === '=' && item[i + 1] !== '=') return i;
        }
        return -1;
    }

    function parseProps(block) {
        const props = {};
        if (!block || block[0] !== '{') return props;
        const inner = block.slice(1, -1);
        for (const item of splitTopLevel(inner)) {
            const eq = indexOfTopLevelEquals(item);
            if (eq === -1) continue;
            const key = item.slice(0, eq).trim();
            const val = item.slice(eq + 1).trim();
            props[key] = val;
        }
        return props;
    }

    function parseShorthand(value) {
        if (!value) return null;
        const text = String(value).trim();
        if (text.startsWith('{')) return parseProps(text);
        const brace = text.indexOf('{');
        if (brace >= 0) {
            const balanced = extractBalanced(text, brace);
            if (balanced) return parseProps(balanced);
        }
        return null;
    }

    function parseNum(raw, def = 0) {
        if (raw === undefined || raw === null) return def;
        const m = String(raw).match(/-?\d+(?:\.\d+)?/);
        return m ? Number(m[0]) : def;
    }

    function parseBool(raw, def = false) {
        if (raw === undefined || raw === null) return def;
        const s = String(raw).trim().toLowerCase();
        if (s === 'true') return true;
        if (s === 'false') return false;
        return def;
    }

    // ── Scope / evaluation helpers ───────────────────────────────────
    let CURRENT_SCOPE = {};
    function evenCeil(size) { let s = Math.ceil(Number(size) || 0); if (s % 2 !== 0) s++; return s; }
    function calcPos(parentW, parentH, x, y, w, h) {
        const ew = evenCeil(w), eh = evenCeil(h);
        const halfW = ew * 0.5, halfH = eh * 0.5;
        const cx = Number(x) + halfW - Number(parentW) * 0.5;
        const cy = Number(parentH) * 0.5 - (Number(y) + halfH);
        return { offsetMin: (cx - halfW) + ' ' + (cy - halfH), offsetMax: (cx + halfW) + ' ' + (cy + halfH) };
    }
    function smartStr(raw, def, scope) {
        const ctx = scope || CURRENT_SCOPE;
        const fallback = def === undefined ? '' : def;
        const rawStr = String(raw === undefined || raw === null ? '' : raw).trim();
        if (!rawStr) return fallback;

        // Evaluate the whole expression first: this handles variables, string
        // concatenation and interpolation in one path.
        const value = evalExpr(rawStr, ctx);
        if (value !== undefined && value !== null) {
            const text = String(value);
            if (text.trim() !== '') return text;
            if (text !== '' && rawStr.includes('{')) {
                const approx = evalExprApprox(rawStr, ctx);
                if (approx !== undefined && String(approx).trim() !== '') return String(approx);
            }
            if (/^(?:@?""|\$@?""|@\$"")$/.test(rawStr)) return '';
        }

        const literal = extractString(rawStr);
        if (literal) return literal;

        // C# enums are usually written as TextAnchor.MiddleCenter or
        // ScrollRect.MovementType.Elastic. The last segment is the CUI value.
        const enumLike = rawStr.match(/^(?:[A-Za-z_]\w*\.)+([A-Za-z_]\w*)$/);
        if (enumLike) return enumLike[1];

        return fallback;
    }
    function smartNum(raw, def, scope) {
        const ctx = scope || CURRENT_SCOPE;
        if (raw === undefined || raw === null) return def === undefined ? 0 : def;
        const v = evalExpr(raw, ctx);
        if (v !== undefined && v !== null && String(v).trim() !== '') return parseNum(v, def === undefined ? 0 : def);
        return parseNum(raw, def === undefined ? 0 : def);
    }
    // ── Safe C#-expression evaluator ─────────────────────────────────
    // The host page runs under a strict CSP (script-src 'self'), so we must never
    // use eval/new Function here. This evaluator is a small, deliberately limited
    // recursive-descent parser that only understands the arithmetic, string and
    // member-access expressions commonly found in CUI helper methods.
    const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
    const SAFE_FUNCTIONS = new Set();
    const APPROX_UNKNOWN = Object.freeze({ valueOf: () => 0, toString: () => '0' });
    let allowUnknownApprox = false;
    const TYPE_NAMES = new Set(['int', 'uint', 'long', 'ulong', 'short', 'ushort', 'byte', 'sbyte', 'float', 'double', 'decimal', 'bool', 'string', 'char', 'object', 'var']);

    function formatInterpValue(value, spec) {
        if (!spec) return value === null || value === undefined ? '' : String(value);
        const fmt = String(spec);
        if (/^[Ff]\d+$/.test(fmt)) return Number(value).toFixed(Number(fmt.slice(1)));
        if (/^N\d*$/.test(fmt)) {
            const digits = fmt.length > 1 ? Number(fmt.slice(1)) : 0;
            return Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
        }
        const zero = fmt.match(/^0(?:\.(0+))?$/);
        if (zero) return Number(value).toFixed(zero[1] ? zero[1].length : 0);
        return value === null || value === undefined ? '' : String(value);
    }

    function formatCsTemplate(fmt, args) {
        if (fmt === null || fmt === undefined) return '';
        return String(fmt).replace(/\{(\d+)(?:,(-?\d+))?(?::([^}]*))?\}/g, (_, index, align, spec) => {
            let out = formatInterpValue(args[Number(index)], spec);
            if (align) {
                const width = Math.abs(Number(align));
                out = Number(align) > 0 ? out.padStart(width) : out.padEnd(width);
            }
            return out;
        });
    }

    function decodeEscape(raw, index) {
        const ch = raw[index + 1];
        if (ch === undefined) return { text: '', next: index + 1 };
        if (ch === 'u' || ch === 'U' || ch === 'x') {
            const max = ch === 'u' ? 4 : ch === 'U' ? 8 : 4;
            let end = index + 2;
            while (end < raw.length && end < index + 2 + max && /[0-9a-fA-F]/.test(raw[end])) end++;
            if (end === index + 2) return { text: ch, next: index + 2 };
            const code = parseInt(raw.slice(index + 2, end), 16);
            return { text: Number.isFinite(code) ? String.fromCodePoint(code) : '', next: end };
        }
        const map = { n: '\n', r: '\r', t: '\t', '0': '\0', '\\': '\\', '"': '"', "'": "'", a: '\x07', b: '\b', f: '\f', v: '\v' };
        return { text: Object.prototype.hasOwnProperty.call(map, ch) ? map[ch] : ch, next: index + 2 };
    }

    function decodeCsString(raw) {
        let out = '';
        for (let i = 0; i < raw.length;) {
            if (raw[i] === '\\') {
                const esc = decodeEscape(raw, i);
                out += esc.text;
                i = esc.next;
            } else {
                out += raw[i++];
            }
        }
        return out;
    }

    function decodeVerbatimString(raw) {
        return String(raw).replace(/""/g, '"');
    }

    const SAFE_GLOBALS = (() => {
        const math = Object.freeze({
            Abs: Math.abs,
            Ceiling: Math.ceil,
            Ceil: Math.ceil,
            Floor: Math.floor,
            Round: Math.round,
            Truncate: Math.trunc,
            Max: Math.max,
            Min: Math.min,
            Pow: Math.pow,
            Sqrt: Math.sqrt,
            Sign: Math.sign,
            PI: Math.PI,
            E: Math.E
        });
        const mathf = Object.freeze({
            Abs: Math.abs,
            CeilToInt: Math.ceil,
            FloorToInt: Math.floor,
            RoundToInt: Math.round,
            Clamp: (v, min, max) => Math.min(Math.max(v, min), max),
            Clamp01: (v) => Math.min(Math.max(v, 0), 1),
            Lerp: (a, b, t) => a + (b - a) * t,
            Max: Math.max,
            Min: Math.min,
            Pow: Math.pow,
            Sqrt: Math.sqrt,
            Sign: Math.sign,
            PI: Math.PI
        });
        const string = Object.freeze({
            Empty: '',
            IsNullOrEmpty: (v) => v === null || v === undefined || String(v) === '',
            IsNullOrWhiteSpace: (v) => v === null || v === undefined || String(v).trim() === '',
            Format: (fmt, ...args) => formatCsTemplate(fmt, args),
            Concat: (...args) => args.map(v => (v === null || v === undefined) ? '' : String(v)).join(''),
            Join: (separator, values) => Array.isArray(values) ? values.join(separator) : ''
        });
        const convert = Object.freeze({
            ToInt32: (v) => Math.trunc(Number(v)) || 0,
            ToInt64: (v) => Math.trunc(Number(v)) || 0,
            ToSingle: (v) => Number(v) || 0,
            ToDouble: (v) => Number(v) || 0,
            ToBoolean: (v) => Boolean(v),
            ToString: (v) => v === null || v === undefined ? '' : String(v)
        });
        return Object.freeze({
            Math: math,
            Mathf: mathf,
            string,
            String: string,
            Convert: convert,
            EvenCeil: evenCeil
        });
    })();

    const SAFE_METHODS = Object.freeze({
        ToString: (v) => v === null || v === undefined ? '' : String(v),
        ToUpper: (v) => String(v).toUpperCase(),
        ToUpperInvariant: (v) => String(v).toUpperCase(),
        ToLower: (v) => String(v).toLowerCase(),
        ToLowerInvariant: (v) => String(v).toLowerCase(),
        Trim: (v) => String(v).trim(),
        TrimStart: (v) => String(v).trimStart(),
        TrimEnd: (v) => String(v).trimEnd(),
        Replace: (v, from, to) => String(v).split(String(from)).join(String(to)),
        Contains: (v, part) => String(v).includes(String(part)),
        StartsWith: (v, part) => String(v).startsWith(String(part)),
        EndsWith: (v, part) => String(v).endsWith(String(part)),
        Substring: (v, start, length) => {
            const s = String(v);
            const at = Math.max(0, Math.trunc(Number(start)) || 0);
            return length === undefined ? s.slice(at) : s.slice(at, at + Math.max(0, Math.trunc(Number(length)) || 0));
        },
        IndexOf: (v, part) => String(v).indexOf(String(part)),
        PadLeft: (v, width, ch = ' ') => String(v).padStart(Number(width) || 0, String(ch || ' ')),
        PadRight: (v, width, ch = ' ') => String(v).padEnd(Number(width) || 0, String(ch || ' '))
    });

    function registerSafeFunctions(table) {
        if (!table || typeof table !== 'object') return;
        for (const value of Object.values(table)) {
            if (typeof value === 'function') SAFE_FUNCTIONS.add(value);
        }
    }
    registerSafeFunctions(SAFE_GLOBALS);
    registerSafeFunctions(SAFE_GLOBALS.Math);
    registerSafeFunctions(SAFE_GLOBALS.Mathf);
    registerSafeFunctions(SAFE_GLOBALS.string);
    registerSafeFunctions(SAFE_GLOBALS.Convert);
    registerSafeFunctions(SAFE_METHODS);

    function safeBound(fn, receiver) {
        const bound = (...args) => fn(receiver, ...args);
        SAFE_FUNCTIONS.add(bound);
        return bound;
    }

    function readQuotedContent(source, start, quote, verbatim) {
        let i = start;
        let raw = '';
        while (i < source.length) {
            const ch = source[i];
            if (!verbatim && ch === '\\') {
                raw += ch + (source[i + 1] || '');
                i += 2;
                continue;
            }
            if (ch === quote) {
                if (verbatim && source[i + 1] === quote) {
                    raw += quote + quote;
                    i += 2;
                    continue;
                }
                return { raw, next: i + 1 };
            }
            raw += ch;
            i++;
        }
        throw new Error('Unterminated string literal');
    }

    function readNumberToken(source, start) {
        let i = start;
        if (source[i] === '0' && /[xX]/.test(source[i + 1] || '')) {
            i += 2;
            while (i < source.length && /[0-9a-fA-F]/.test(source[i])) i++;
        } else {
            if (source[i] === '.') {
                i++;
                while (i < source.length && /[0-9]/.test(source[i])) i++;
            } else {
                while (i < source.length && /[0-9]/.test(source[i])) i++;
                if (source[i] === '.' && /[0-9]/.test(source[i + 1] || '')) {
                    i++;
                    while (i < source.length && /[0-9]/.test(source[i])) i++;
                }
            }
            if (/[eE]/.test(source[i] || '') && (/[0-9]/.test(source[i + 1] || '') || (/[+-]/.test(source[i + 1] || '') && /[0-9]/.test(source[i + 2] || '')))) {
                i += 2;
                while (i < source.length && /[0-9]/.test(source[i])) i++;
            }
        }
        while (i < source.length && /[fFdDmMlLuU]/.test(source[i])) i++;
        const raw = source.slice(start, i);
        const numeric = /^0[xX]/.test(raw)
            ? parseInt(raw.replace(/[fFdDmMlLuU]+$/, ''), 16)
            : Number(raw.replace(/[fFdDmMlLuU]+$/, ''));
        return { token: { type: 'num', value: numeric }, next: i };
    }

    function tokenizeExpression(source) {
        const tokens = [];
        let i = 0;
        while (i < source.length) {
            const ch = source[i];
            if (/\s/.test(ch)) { i++; continue; }

            if (ch === '$' && source[i + 1] === '@' && source[i + 2] === '"') {
                const read = readQuotedContent(source, i + 3, '"', true);
                tokens.push({ type: 'interp', raw: read.raw, verbatim: true });
                i = read.next;
                continue;
            }
            if (ch === '@' && source[i + 1] === '$' && source[i + 2] === '"') {
                const read = readQuotedContent(source, i + 3, '"', true);
                tokens.push({ type: 'interp', raw: read.raw, verbatim: true });
                i = read.next;
                continue;
            }
            if (ch === '$' && source[i + 1] === '"') {
                const read = readQuotedContent(source, i + 2, '"', false);
                tokens.push({ type: 'interp', raw: read.raw, verbatim: false });
                i = read.next;
                continue;
            }
            if (ch === '@' && source[i + 1] === '"') {
                const read = readQuotedContent(source, i + 2, '"', true);
                tokens.push({ type: 'str', value: decodeVerbatimString(read.raw) });
                i = read.next;
                continue;
            }
            if (ch === '"') {
                const read = readQuotedContent(source, i + 1, '"', false);
                tokens.push({ type: 'str', value: decodeCsString(read.raw) });
                i = read.next;
                continue;
            }
            if (ch === "'") {
                const read = readQuotedContent(source, i + 1, "'", false);
                tokens.push({ type: 'str', value: decodeCsString(read.raw) });
                i = read.next;
                continue;
            }
            if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] || ''))) {
                const read = readNumberToken(source, i);
                tokens.push(read.token);
                i = read.next;
                continue;
            }
            if (/[A-Za-z_]/.test(ch) || (ch === '@' && /[A-Za-z_]/.test(source[i + 1] || ''))) {
                let start = i;
                if (ch === '@') i++;
                while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i++;
                tokens.push({ type: 'ident', value: source.slice(start, i).replace(/^@/, '') });
                continue;
            }

            const multi = ['??=', '?.', '??', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '=>', '::'];
            const op = multi.find(candidate => source.startsWith(candidate, i));
            if (op) {
                tokens.push({ type: 'punct', value: op });
                i += op.length;
                continue;
            }
            if ('+-*/%()[]{}.,?:!<>='.includes(ch)) {
                tokens.push({ type: 'punct', value: ch });
                i++;
                continue;
            }
            throw new Error('Unexpected character in expression: ' + ch);
        }
        tokens.push({ type: 'eof', value: '' });
        return tokens;
    }

    function findInterpEnd(raw, start) {
        let depth = 0;
        let i = start;
        while (i < raw.length) {
            const ch = raw[i];
            if (ch === '"' || ch === "'") {
                const quote = ch;
                i++;
                while (i < raw.length) {
                    if (raw[i] === '\\') { i += 2; continue; }
                    if (raw[i] === quote) { i++; break; }
                    i++;
                }
                continue;
            }
            if (ch === '{') depth++;
            else if (ch === '}') {
                depth--;
                if (depth === 0) return i;
            }
            i++;
        }
        return -1;
    }

    function splitInterpSpec(inner) {
        let depth = 0;
        let inString = false;
        let inChar = false;
        let comma = -1;
        let colon = -1;
        let hasTernary = false;
        for (let i = 0; i < inner.length; i++) {
            const ch = inner[i];
            if (inString || inChar) {
                if (ch === '\\') { i++; continue; }
                if (inString && ch === '"') inString = false;
                else if (inChar && ch === "'") inChar = false;
                continue;
            }
            if (ch === '"') { inString = true; continue; }
            if (ch === "'") { inChar = true; continue; }
            if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
            if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
            if (depth !== 0) continue;
            if (ch === '?') hasTernary = true;
            else if (ch === ',' && comma < 0) comma = i;
            else if (ch === ':' && colon < 0 && !hasTernary) colon = i;
        }
        let end = inner.length;
        if (comma >= 0) end = Math.min(end, comma);
        if (colon >= 0) end = Math.min(end, colon);
        return {
            expr: inner.slice(0, end).trim(),
            format: colon >= 0 ? inner.slice(colon + 1).trim() : ''
        };
    }

    function evalInterp(raw, verbatim, scope) {
        let out = '';
        let i = 0;
        while (i < raw.length) {
            const ch = raw[i];
            if (ch === '{') {
                if (raw[i + 1] === '{') { out += '{'; i += 2; continue; }
                const end = findInterpEnd(raw, i);
                if (end < 0) throw new Error('Unterminated interpolation');
                const spec = splitInterpSpec(raw.slice(i + 1, end));
                out += formatInterpValue(evalExpr(spec.expr, scope), spec.format);
                i = end + 1;
                continue;
            }
            if (ch === '}') {
                if (raw[i + 1] === '}') { out += '}'; i += 2; continue; }
                out += '}';
                i++;
                continue;
            }
            if (!verbatim && ch === '\\') {
                const esc = decodeEscape(raw, i);
                out += esc.text;
                i = esc.next;
                continue;
            }
            if (verbatim && ch === '"' && raw[i + 1] === '"') {
                out += '"';
                i += 2;
                continue;
            }
            out += ch;
            i++;
        }
        return out;
    }

    function lookupIdentifier(name, scope) {
        if (DANGEROUS_KEYS.has(name)) return undefined;
        if (scope && Object.prototype.hasOwnProperty.call(scope, name)) {
            const value = scope[name];
            if (typeof value === 'function' && !SAFE_FUNCTIONS.has(value)) return undefined;
            return value;
        }
        if (Object.prototype.hasOwnProperty.call(SAFE_GLOBALS, name)) return SAFE_GLOBALS[name];
        return allowUnknownApprox ? APPROX_UNKNOWN : undefined;
    }

    function getMember(base, name) {
        if (DANGEROUS_KEYS.has(name)) return undefined;
        if (base === APPROX_UNKNOWN) return APPROX_UNKNOWN;
        if (base === null || base === undefined) return undefined;

        if (typeof base === 'string') {
            if (name === 'Length' || name === 'Count') return base.length;
            if (Object.prototype.hasOwnProperty.call(SAFE_METHODS, name)) return safeBound(SAFE_METHODS[name], base);
            return undefined;
        }
        if (typeof base === 'number' || typeof base === 'boolean') {
            if (Object.prototype.hasOwnProperty.call(SAFE_METHODS, name)) return safeBound(SAFE_METHODS[name], base);
            return undefined;
        }
        if (Array.isArray(base)) {
            if (name === 'Length' || name === 'Count') return base.length;
            if (Object.prototype.hasOwnProperty.call(SAFE_METHODS, name)) return safeBound(SAFE_METHODS[name], base);
            return undefined;
        }
        if (typeof base === 'object') {
            if (Object.prototype.hasOwnProperty.call(base, name)) {
                const value = base[name];
                if (typeof value === 'function' && !SAFE_FUNCTIONS.has(value)) return undefined;
                return value;
            }
            if (name === 'ToString') return safeBound(SAFE_METHODS.ToString, base);
        }
        return undefined;
    }

    function getIndex(base, key) {
        const property = String(key);
        if (DANGEROUS_KEYS.has(property)) return undefined;
        if (base === APPROX_UNKNOWN) return APPROX_UNKNOWN;
        if (base === null || base === undefined) return undefined;
        if (typeof base === 'string' || Array.isArray(base)) {
            const index = Math.trunc(Number(key));
            if (Number.isFinite(index) && index >= 0 && index < base.length) return base[index];
            return undefined;
        }
        if (typeof base === 'object' && Object.prototype.hasOwnProperty.call(base, property)) {
            const value = base[property];
            if (typeof value === 'function' && !SAFE_FUNCTIONS.has(value)) return undefined;
            return value;
        }
        return undefined;
    }

    function callValue(value, args) {
        if (value === APPROX_UNKNOWN) {
            // In approximate mode an unknown helper like GetLang("key") is best
            // represented by its first string argument, not by zero.
            const literal = args.find(arg => typeof arg === 'string' && arg.trim() !== '');
            return literal !== undefined ? literal : APPROX_UNKNOWN;
        }
        if (typeof value !== 'function' || !SAFE_FUNCTIONS.has(value)) return undefined;
        try { return value(...args); }
        catch (e) { return undefined; }
    }

    function applyBinary(op, left, right) {
        switch (op) {
            case '+':
                if (left === undefined || right === undefined) return undefined;
                if (typeof left === 'string' || typeof right === 'string') return String(left) + String(right);
                return Number(left) + Number(right);
            case '-': return Number(left) - Number(right);
            case '*': return Number(left) * Number(right);
            case '/': {
                const divisor = Number(right);
                return divisor === 0 ? undefined : Number(left) / divisor;
            }
            case '%': {
                const divisor = Number(right);
                return divisor === 0 ? undefined : Number(left) % divisor;
            }
            case '==': return left === right;
            case '!=': return left !== right;
            case '<': return (typeof left === 'string' && typeof right === 'string') ? left < right : Number(left) < Number(right);
            case '>': return (typeof left === 'string' && typeof right === 'string') ? left > right : Number(left) > Number(right);
            case '<=': return (typeof left === 'string' && typeof right === 'string') ? left <= right : Number(left) <= Number(right);
            case '>=': return (typeof left === 'string' && typeof right === 'string') ? left >= right : Number(left) >= Number(right);
            case '&&': return Boolean(left) && Boolean(right);
            case '||': return Boolean(left) || Boolean(right);
            case '??': return left === null || left === undefined ? right : left;
            default: return undefined;
        }
    }

    function castValue(type, value) {
        if (TYPE_NAMES.has(type)) {
            if (['int', 'uint', 'long', 'ulong', 'short', 'ushort', 'byte', 'sbyte', 'float', 'double', 'decimal'].includes(type)) return Number(value);
            if (type === 'bool') return Boolean(value);
            if (type === 'string' || type === 'char') return value === null || value === undefined ? '' : String(value);
        }
        return value;
    }

    function evaluateTokens(tokens, scope) {
        let pos = 0;
        const peek = (offset = 0) => tokens[pos + offset] || { type: 'eof', value: '' };
        const match = (value) => {
            if (peek().value === value) { pos++; return true; }
            return false;
        };
        const expect = (value) => {
            if (!match(value)) throw new Error('Expected ' + value);
        };

        function parseExpression() { return parseTernary(); }

        function parseTernary() {
            const condition = parseBinary(0);
            if (!match('?')) return condition;
            const whenTrue = parseExpression();
            expect(':');
            const whenFalse = parseExpression();
            return condition ? whenTrue : whenFalse;
        }

        function parseBinary(minPrecedence) {
            let left = parseUnary();
            while (true) {
                const op = peek().value;
                const precedence = { '||': 1, '&&': 2, '??': 0.5, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 }[op];
                if (!precedence || precedence < minPrecedence) break;
                pos++;
                const right = parseBinary(op === '??' ? precedence : precedence + 1);
                left = applyBinary(op, left, right);
            }
            return left;
        }

        function parseUnary() {
            if (match('+')) return Number(parseUnary());
            if (match('-')) return -Number(parseUnary());
            if (match('!')) return !parseUnary();
            if (match('~')) return ~Number(parseUnary());
            if (peek().value === '(' && peek(1).type === 'ident' && TYPE_NAMES.has(peek(1).value) && peek(2).value === ')') {
                const type = peek(1).value;
                pos += 3;
                return castValue(type, parseUnary());
            }
            return parsePostfix();
        }

        function parsePostfix() {
            let value = parsePrimary();
            while (true) {
                if (peek().value === '.' || peek().value === '?.') {
                    pos++;
                    const name = peek();
                    if (name.type !== 'ident') throw new Error('Expected member name');
                    pos++;
                    value = getMember(value, name.value);
                    continue;
                }
                if (match('[')) {
                    const key = parseExpression();
                    expect(']');
                    value = getIndex(value, key);
                    continue;
                }
                if (match('(')) {
                    const args = [];
                    if (!match(')')) {
                        do { args.push(parseExpression()); } while (match(','));
                        expect(')');
                    }
                    value = callValue(value, args);
                    continue;
                }
                break;
            }
            return value;
        }

        function parsePrimary() {
            const token = peek();
            if (token.type === 'num' || token.type === 'str') { pos++; return token.value; }
            if (token.type === 'interp') { pos++; return evalInterp(token.raw, token.verbatim, scope); }
            if (token.type === 'ident') {
                pos++;
                if (token.value === 'true') return true;
                if (token.value === 'false') return false;
                if (token.value === 'null') return null;
                return lookupIdentifier(token.value, scope);
            }
            if (match('(')) {
                const value = parseExpression();
                expect(')');
                return value;
            }
            throw new Error('Unexpected token');
        }

        const result = parseExpression();
        if (peek().type !== 'eof') throw new Error('Unexpected trailing tokens');
        return result;
    }

    function evalExpr(expr, scope) {
        const source = String(expr === undefined || expr === null ? '' : expr).trim();
        if (!source) return '';
        try {
            return evaluateTokens(tokenizeExpression(source), scope || CURRENT_SCOPE || {});
        } catch (e) {
            return undefined;
        }
    }

    function evalExprApprox(expr, scope) {
        const source = String(expr === undefined || expr === null ? '' : expr).trim();
        if (!source) return '';
        const previous = allowUnknownApprox;
        allowUnknownApprox = true;
        try {
            return evaluateTokens(tokenizeExpression(source), scope || CURRENT_SCOPE || {});
        } catch (e) {
            return undefined;
        } finally {
            allowUnknownApprox = previous;
        }
    }
    function parseObjectInitializer(raw, scope) {
        const text = String(raw || '');
        const open = text.indexOf('{');
        if (open < 0) return undefined;
        const body = extractBalanced(text, open);
        if (!body) return undefined;
        const props = parseProps(body);
        const obj = {};
        for (const key of Object.keys(props)) {
            const value = String(props[key]).trim();
            if (/^new\s+/i.test(value) && value.includes('{')) {
                const nested = parseObjectInitializer(value, scope);
                if (nested !== undefined) obj[key] = nested;
                continue;
            }
            const evaluated = evalExpr(value, scope);
            if (evaluated !== undefined) obj[key] = evaluated;
        }
        return obj;
    }

    function applyConfigDefaults(source, scope) {
        const methods = extractMethodDefinitions(source);
        const defaultMethod = methods.find(method => /^DefaultConfig$/i.test(method.name));
        if (defaultMethod) {
            const match = defaultMethod.body.match(/return\s+new\s+[\w.<>]+\s*(?:\([^)]*\))?\s*\{/);
            if (match) {
                const parsed = parseObjectInitializer(defaultMethod.body.slice(match.index), scope);
                if (parsed !== undefined) {
                    const assigned = source.match(/\b(config|_config|cfg|settings)\s*=\s*[\w.]+\.DefaultConfig\s*\(\s*\)/i);
                    if (assigned) scope[assigned[1]] = parsed;
                    else if (!scope.config) scope.config = parsed;
                }
            }
        }

        const directRe = /\b(config|_config|cfg|settings)\s*=\s*new\s+[\w.<>]+\s*(?:\([^)]*\))?\s*\{/g;
        let match;
        while ((match = directRe.exec(source)) !== null) {
            const open = source.indexOf('{', match.index + match[0].length - 1);
            const body = extractBalanced(source, open);
            if (!body) continue;
            const parsed = parseObjectInitializer(body, scope);
            if (parsed !== undefined) scope[match[1]] = parsed;
        }
    }

    function applyLocalDeclarations(body, scope) {
        const declRe = /\b(?:(?:static|readonly|const)\s+)*(?:float|int|uint|long|ulong|short|byte|double|decimal|string|bool|var)\s+@?(\w+)\s*=\s*([^;]+);/g;
        const decls = [];
        let match;
        while ((match = declRe.exec(body)) !== null) decls.push({ name: match[1], expr: match[2].trim() });
        for (const decl of decls) {
            let value = evalExpr(decl.expr, scope);
            if (value === undefined) value = evalExprApprox(decl.expr, scope);
            if (value !== undefined) scope[decl.name] = value;
        }
        return scope;
    }

    function buildScope(source) {
        const scope = { EvenCeil: evenCeil };
        const methodRanges = extractMethodDefinitions(source).map(method => ({ start: method.start, end: method.end }));
        const fieldSource = removeRanges(source, methodRanges);
        const declRe = /\b(?:(?:static|readonly|const)\s+)*(?:float|int|uint|long|ulong|short|byte|double|decimal|string|bool|var)\s+@?(\w+)\s*=\s*([^;]+);/g;
        let m;
        const decls = [];
        while ((m = declRe.exec(fieldSource)) !== null) decls.push({ name: m[1], expr: m[2].trim() });
        for (const d of decls) {
            try {
                const v = evalExpr(d.expr, scope);
                if (v !== undefined) scope[d.name] = v;
            } catch (e) { /* ignore */ }
        }

        // Common color maps: new Dictionary<string, string> { { "dark", "0.1 ..." } }
        const dictRe = /\b(?:(?:private|public|internal|protected|static|readonly)\s+)*(?:Dictionary|IDictionary|SortedDictionary)\s*<\s*string\s*,\s*string\s*>\s+(\w+)\s*=\s*new\s+(?:Dictionary|IDictionary|SortedDictionary)\s*<[^>]*>\s*(?:\(\))?\s*\{/g;
        while ((m = dictRe.exec(source)) !== null) {
            const open = source.indexOf('{', m.index + m[0].length - 1);
            const body = extractBalanced(source, open);
            if (!body) continue;
            const map = {};
            const entryRe = /\{\s*"((?:\\.|[^"\\])*)"\s*,\s*"((?:\\.|[^"\\])*)"\s*\}/g;
            let entry;
            while ((entry = entryRe.exec(body)) !== null) {
                map[unescapeCsString(entry[1])] = unescapeCsString(entry[2]);
            }
            const indexerRe = /\[\s*"((?:\\.|[^"\\])*)"\s*\]\s*=\s*"((?:\\.|[^"\\])*)"/g;
            while ((entry = indexerRe.exec(body)) !== null) {
                map[unescapeCsString(entry[1])] = unescapeCsString(entry[2]);
            }
            if (Object.keys(map).length) scope[m[1]] = map;
        }

        applyConfigDefaults(source, scope);

        // Resolve the Configuration class so `_config.Ui.MainPanel.Width` etc. evaluate.
        try {
            const configObj = buildConfigObject(source);
            if (configObj && Object.keys(configObj).length) {
                if (!scope._config) scope._config = configObj;
                if (!scope.config) scope.config = configObj;
            }
        } catch { /* ignore */ }

        return scope;
    }

    // Resolve a plugin's Configuration class (and nested settings classes) into a plain
    // object, so config-driven geometry like `_config.Ui.MainPanel.Width` can be evaluated.
    function buildConfigObject(source) {
        const classes = new Map(); // name -> Map<fieldName, rawExpr>
        const classRe = /\b(?:public|private|internal|protected)?\s*(?:static|sealed|abstract|partial)?\s*class\s+(\w+)\s*(?::\s*[^{]+)?\s*\{/g;
        let m;
        while ((m = classRe.exec(source)) !== null) {
            const name = m[1];
            if (classes.has(name)) continue;
            const open = source.indexOf('{', m.index);
            const body = extractBalanced(source, open);
            if (!body) { classRe.lastIndex = open + 1; continue; }
            const inner = body.slice(1, -1);
            const fields = new Map();

            const fieldRe = /\b(?:public|private|internal|protected)\s+(?:static\s+|readonly\s+)*(?:[A-Za-z_]\w*(?:\.\w+)*)(?:<[^>]*>)?\s+(\w+)\s*=\s*([^;]+);/g;
            let fm;
            while ((fm = fieldRe.exec(inner)) !== null) {
                if (!fields.has(fm[1])) fields.set(fm[1], fm[2].trim());
            }

            const ctorRe = /\bpublic\s+(\w+)\s*\([^)]*\)\s*\{/g;
            let cm;
            while ((cm = ctorRe.exec(inner)) !== null) {
                const ctorOpen = inner.indexOf('{', cm.index);
                const ctorBody = extractBalanced(inner, ctorOpen);
                if (!ctorBody) continue;
                const assignRe = /\b([A-Za-z_]\w*)\s*=\s*([^;]+);/g;
                let am;
                while ((am = assignRe.exec(ctorBody)) !== null) {
                    if (!/^[A-Za-z_]\w*$/.test(am[1])) continue;
                    fields.set(am[1], am[2].trim());
                }
            }

            classes.set(name, fields);
            classRe.lastIndex = open + 1;
        }

        const cache = new Map();
        function resolveValue(raw, depth) {
            if (depth > 8) return undefined;
            const text = String(raw === undefined || raw === null ? '' : raw).trim();
            if (!text) return undefined;
            if (/^-?\d+(\.\d+)?f?$/.test(text)) return parseFloat(text);
            if (/^(true|false)$/.test(text)) return text === 'true';
            if (/^@?"/.test(text)) {
                const lit = extractString(text);
                return lit !== '' ? lit : undefined;
            }
            const newMatch = text.match(/^new\s+([\w.<>]+)\s*(?:\([^)]*\))?\s*\{?/);
            if (newMatch) {
                const typeName = newMatch[1].split('.').pop().replace(/<.*>$/, '');
                const base = resolve(typeName, depth + 1);
                if (base === undefined) return undefined;
                const result = { ...base };
                const initOpen = text.indexOf('{');
                if (initOpen >= 0) {
                    const initBody = extractBalanced(text, initOpen);
                    if (initBody) {
                        const props = parseProps(initBody);
                        for (const key of Object.keys(props)) {
                            const v = resolveValue(props[key], depth + 1);
                            if (v !== undefined) result[key] = v;
                        }
                    }
                }
                return result;
            }
            return undefined;
        }

        function resolve(name, depth) {
            if (cache.has(name)) return cache.get(name);
            const cls = classes.get(name);
            if (!cls) return undefined;
            const obj = {};
            for (const [field, raw] of cls) {
                const value = resolveValue(raw, depth + 1);
                if (value !== undefined) obj[field] = value;
            }
            cache.set(name, obj);
            return obj;
        }

        return resolve('Configuration', 0);
    }

    // Bind nested-type aliases such as `Configuration.UiSettings ui = _config.Ui;` so
    // `ui.MainPanel.Width` resolves against the config object.
    function applyObjectAliases(body, scope) {
        const aliasRe = /\b([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)\s+(@?\w+)\s*=\s*([^;]+);/g;
        let m;
        const aliases = [];
        while ((m = aliasRe.exec(body)) !== null) aliases.push({ name: m[2], expr: m[3].trim() });
        for (const a of aliases) {
            const value = evalExpr(a.expr, scope);
            if (value !== undefined) scope[a.name] = value;
            else {
                const approx = evalExprApprox(a.expr, scope);
                if (approx !== undefined) scope[a.name] = approx;
            }
        }
        return scope;
    }
    function stripHelperMethods(source) {
        let s = source;
        const methodRe = /\b(?:private|public|protected|static|readonly|async)\s+[\w<>,\s\[\]\(\)]+\s+(Add[A-Za-z]+|CalcPos|EvenCeil|ReplaceNewlines|FormatRate|FormatHms|FindItemId)\s*\(/g;
        let m;
        const ranges = [];
        while ((m = methodRe.exec(s)) !== null) {
            const openBrace = s.indexOf('{', m.index);
            if (openBrace < 0) continue;
            const bal = extractBalanced(s, openBrace);
            if (!bal) continue;
            ranges.push({ start: m.index, end: openBrace + bal.length });
            methodRe.lastIndex = openBrace + bal.length;
        }
        for (let i = ranges.length - 1; i >= 0; i--) {
            s = s.slice(0, ranges[i].start) + s.slice(ranges[i].end);
        }
        return s;
    }
    function removeLoopBodies(source) {
        let s = source;
        const loopRe = /\b(?:foreach|for)\s*\([^)]*\)\s*\{/g;
        let m;
        const ranges = [];
        while ((m = loopRe.exec(s)) !== null) {
            const openBrace = s.indexOf('{', m.index);
            if (openBrace < 0) continue;
            const bal = extractBalanced(s, openBrace);
            if (!bal) continue;
            ranges.push({ start: m.index, end: openBrace + bal.length });
            loopRe.lastIndex = openBrace + bal.length;
        }
        for (let i = ranges.length - 1; i >= 0; i--) {
            s = s.slice(0, ranges[i].start) + s.slice(ranges[i].end);
        }
        return s;
    }
    function createNodeFromHelper(helperName, argsRaw, scope) {
        const M = window.CuiModel;
        if (!M) return null;
        const ev = (raw) => evalExpr(raw, scope);
        const parentName = String(ev(argsRaw[1]) || 'Overlay');
        const name = String(ev(argsRaw[2]) || M.genId('Cui'));
        let parentW, parentH, x, y, w, h;
        if (helperName === 'AddHorizontalScroll' || helperName === 'AddVerticalScroll') {
            parentW = ev(argsRaw[3]); parentH = ev(argsRaw[4]); x = ev(argsRaw[5]); y = ev(argsRaw[6]);
            const viewW = ev(argsRaw[7]); const viewH = ev(argsRaw[8]);
            w = viewW; h = viewH;
        } else {
            parentW = ev(argsRaw[3]); parentH = ev(argsRaw[4]); x = ev(argsRaw[5]); y = ev(argsRaw[6]);
            w = ev(argsRaw[7]); h = ev(argsRaw[8]);
        }
        const rect = calcPos(parentW, parentH, x, y, w, h);
        const node = M.createNode('panel', { name: name, layer: CUI_LAYERS.includes(parentName) ? parentName : 'Overlay' });
        node.rect.anchorMin = '0.5 0.5';
        node.rect.anchorMax = '0.5 0.5';
        node.rect.offsetMin = rect.offsetMin;
        node.rect.offsetMax = rect.offsetMax;
        if (helperName === 'AddBox') {
            node.kind = 'panel';
            node.image.enabled = true;
            node.image.color = '0 0 0 0';
        } else if (helperName === 'AddBg') {
            node.kind = 'panel';
            node.image.enabled = true;
            node.image.color = String(ev(argsRaw[9]) || '1 1 1 1');
        } else if (helperName === 'AddLabel') {
            node.kind = 'label';
            node.image.enabled = false;
            node.text.enabled = true;
            node.text.text = String(ev(argsRaw[9]) || '');
            node.text.align = String(ev(argsRaw[10]) || 'MiddleCenter');
            node.text.fontSize = Number(ev(argsRaw[11])) || 14;
            node.text.color = String(ev(argsRaw[12]) || '1 1 1 1');
            if (argsRaw[13]) node.text.font = String(ev(argsRaw[13]) || node.text.font);
        } else if (helperName === 'AddButton') {
            node.kind = 'button';
            node.image.enabled = false;
            node.button.enabled = true;
            node.button.color = '0 0 0 0';
            node.button.normalColor = '0 0 0 0';
            node.button.highlightedColor = '0 0 0 0';
            node.button.pressedColor = '0 0 0 0';
            node.button.selectedColor = '';
            node.button.disabledColor = '0 0 0 0';
            node.button.command = String(ev(argsRaw[9]) || '');
            node.text.enabled = false;
            node.text.text = '';
        } else if (helperName === 'AddRaw') {
            node.kind = 'rawimage';
            node.image.enabled = false;
            node.rawImage.enabled = true;
            const pngKey = ev(argsRaw[9]);
            node.rawImage.png = (pngKey === null || pngKey === undefined) ? '' : String(pngKey);
            node.rawImage.steamId = argsRaw[10] ? String(ev(argsRaw[10]) || '') : '';
            node.rawImage.color = argsRaw[11] ? String(ev(argsRaw[11]) || '1 1 1 1') : '1 1 1 1';
        } else if (helperName === 'AddItemIcon') {
            node.kind = 'itemicon';
            node.image.enabled = false;
            node.itemIcon.enabled = true;
            const shortname = String(ev(argsRaw[9]) || '');
            const item = (window.RUST_ITEMS || []).find(entry => entry.shortname === shortname);
            node.itemIcon.shortname = shortname;
            node.itemIcon.itemId = item ? item.id : node.itemIcon.itemId;
            node.itemIcon.color = '1 1 1 1';
        } else if (helperName === 'AddInputField') {
            node.kind = 'input';
            node.image.enabled = false;
            node.input.enabled = true;
            node.input.text = String(ev(argsRaw[9]) || '');
            node.input.align = String(ev(argsRaw[10]) || 'MiddleLeft');
            node.input.fontSize = Number(ev(argsRaw[11])) || 14;
            node.input.color = String(ev(argsRaw[12]) || '1 1 1 1');
            if (argsRaw[13]) node.input.font = String(ev(argsRaw[13]) || node.input.font);
        } else if (helperName === 'AddHorizontalScroll') {
            node.kind = 'scrollview';
            node.image.enabled = false;
            node.scrollView.enabled = true;
            node.scrollView.horizontal = true;
            node.scrollView.vertical = false;
            node.scrollView.contentWidth = Number(ev(argsRaw[9])) || 0;
            node.scrollView.contentHeight = Number(ev(argsRaw[8])) || 0;
        } else if (helperName === 'AddVerticalScroll') {
            node.kind = 'scrollview';
            node.image.enabled = false;
            node.scrollView.enabled = true;
            node.scrollView.horizontal = false;
            node.scrollView.vertical = true;
            node.scrollView.contentWidth = Number(ev(argsRaw[7])) || 0;
            node.scrollView.contentHeight = Number(ev(argsRaw[9])) || 0;
        }
        return { node, parentName };
    }
    function parseHelperCalls(source, scope) {
        const results = [];
        const helperNames = 'AddBox|AddBg|AddLabel|AddButton|AddRaw|AddItemIcon|AddInputField|AddHorizontalScroll|AddVerticalScroll';
        const re = new RegExp('\\b(' + helperNames + ')\\s*\\(', 'g');
        let m;
        while ((m = re.exec(source)) !== null) {
            const openIdx = source.indexOf('(', m.index);
            const bal = extractBalanced(source, openIdx);
            if (!bal) continue;
            const inner = bal.slice(1, -1);
            const argsRaw = splitTopLevel(inner);
            const nodeInfo = createNodeFromHelper(m[1], argsRaw, scope);
            if (nodeInfo) results.push({ ...nodeInfo, index: m.index });
            re.lastIndex = openIdx + bal.length;
        }
        return results;
    }
    function parseForeachLoops(source, baseScope) {
        const results = [];
        const re = /foreach\s*\(\s*var\s+(\w+)\s+in\s+(\w+)\s*\)\s*\{/g;
        let m;
        while ((m = re.exec(source)) !== null) {
            const loopVar = m[1];
            const collName = m[2];
            const openBrace = source.indexOf('{', m.index);
            const bodyBal = extractBalanced(source, openBrace);
            if (!bodyBal) continue;
            const body = bodyBal.slice(1, -1);
            const arrDeclRe = new RegExp('var\\s+' + collName + '\\s*=\\s*new\\s*\\(([^)]*)\\)\\[\\]\\s*\\{', 'g');
            const arrMatch = arrDeclRe.exec(source);
            let elements = [];
            if (arrMatch) {
                const arrOpen = source.indexOf('{', arrMatch.index + arrMatch[0].length - 1);
                const arrBal = extractBalanced(source, arrOpen);
                if (arrBal) {
                    const arrInner = arrBal.slice(1, -1);
                    const typeStr = arrMatch[1];
                    const fieldNames = [];
                    const fieldRe = /\w+\s+(\w+)/g;
                    let fm;
                    while ((fm = fieldRe.exec(typeStr)) !== null) fieldNames.push(fm[1]);
                    let i = 0;
                    while (i < arrInner.length) {
                        if (arrInner[i] === ' ' || arrInner[i] === ',') { i++; continue; }
                        if (arrInner[i] === '(') {
                            const bal = extractBalanced(arrInner, i);
                            if (bal) {
                                const tupleInner = bal.slice(1, -1);
                                const argStrs = splitTopLevel(tupleInner);
                                const obj = {};
                                fieldNames.forEach((f, idx) => {
                                    obj[f] = evalExpr(argStrs[idx], baseScope);
                                });
                                elements.push(obj);
                                i += bal.length;
                                continue;
                            }
                        }
                        i++;
                    }
                }
            }
            if (!elements.length) {
                re.lastIndex = openBrace + bodyBal.length;
                continue;
            }
            for (const el of elements) {
                const scope = Object.assign({}, baseScope);
                scope[loopVar] = el;
                CURRENT_SCOPE = scope;
                const calls = parseHelperCalls(body, scope);
                for (const call of calls) results.push({ ...call, index: m.index + (call.index || 0) });

                // Raw CuiElement/CuiPanel/CuiLabel blocks inside the loop body.
                for (const block of findElementBlocks(body)) {
                    const props = parseProps(block.block);
                    const components = parseComponents(props.Components || props.components || '');
                    let parentName = smartStr(props.Parent || props.parent || 'Overlay', 'Overlay') || 'Overlay';
                    let nameOverride = smartStr(props.Name || props.name || '', '') || '';
                    if (block.trailing) {
                        const trimmed = block.trailing.replace(/^\s*,\s*/, '').replace(/\)\s*$/, '');
                        const args = splitTopLevel(trimmed);
                        if (args.length >= 1) parentName = smartStr(args[0], 'Overlay') || 'Overlay';
                        if (args.length >= 2) nameOverride = smartStr(args[1], '') || '';
                    }
                    const node = buildNodeFromRaw(block.kind, props, components, parentName, nameOverride, scope);
                    if (node) results.push({ node, parentName, index: m.index + block.index });
                }
            }
            re.lastIndex = openBrace + bodyBal.length;
        }
        return results;
    }

    // ── Marker / JSON extraction ──────────────────────────────────────
    function tryMarker(source) {
        const m = source.match(/\/\*\s*RUST_CUI_STUDIO_JSON\s*([\s\S]*?)\*\//);
        if (m) {
            try { return JSON.parse(m[1]); } catch (e) { /* fall through */ }
        }
        // line-based marker
        const m2 = source.match(/\/\/\s*RUST_CUI_STUDIO_JSON:\s*(.+)/);
        if (m2) {
            try { return JSON.parse(m2[1]); } catch (e) { /* fall through */ }
        }
        return null;
    }

    function tryJsonStrings(source) {
        // Look for a JSON array embedded in a string literal containing "name" and "components"
        const results = [];
        const re = /"((?:\\.|[^"\\])*)"/g;
        let m;
        while ((m = re.exec(source)) !== null) {
            const s = unescapeCsString(m[1]);
            if (s.trim().startsWith('[') && s.includes('"name"') && s.includes('components')) {
                try {
                    const arr = JSON.parse(s);
                    if (Array.isArray(arr) && arr.length) results.push(arr);
                } catch (e) { /* ignore */ }
            }
        }
        return results.length ? results[0] : null;
    }

    function extractPluginName(source) {
        const m = source.match(/\[Info\(\s*"([^"]+)"/);
        return m ? m[1] : '';
    }

    function extractChatCommand(source) {
        const m = source.match(/\[ChatCommand\(\s*"([^"]+)"/);
        return m ? m[1] : '';
    }

    // ── Raw CuiElement / CuiButton block parsing ──────────────────────
    function readTrailing(source, start) {
        let i = start;
        let depth = 0;
        let inStr = false;
        for (; i < source.length; i++) {
            const ch = source[i];
            if (inStr) {
                if (ch === '\\') { i++; continue; }
                if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; continue; }
            if (ch === '/' && source[i + 1] === '/') { i = source.indexOf('\n', i + 2); if (i < 0) break; continue; }
            if (ch === '/' && source[i + 1] === '*') { i = source.indexOf('*/', i + 2); if (i < 0) break; i++; continue; }
            if (ch === ';' && depth === 0) return source.slice(start, i);
            if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
            if (ch === ')' || ch === ']' || ch === '}') {
                if (depth === 0) return source.slice(start, ch === ')' || ch === ']' ? i + 1 : i);
                depth--;
            }
        }
        return source.slice(start, i);
    }

    function findElementBlocks(source) {
        const blocks = [];
        const re = /\bnew\s+(CuiElement|CuiPanel|CuiButton|CuiLabel|CuiImage|CuiRawImage|CuiInputField|CuiScrollView|CuiText|CuiCountdown)\s*(?:\(\s*\))?\s*\{/g;
        let m;
        while ((m = re.exec(source)) !== null) {
            const openIdx = source.indexOf('{', m.index);
            const bal = extractBalanced(source, openIdx);
            if (!bal) continue;
            const trailing = readTrailing(source, openIdx + bal.length);
            blocks.push({ kind: m[1], block: bal, trailing, index: m.index });
            re.lastIndex = openIdx + bal.length;
        }
        return blocks;
    }

    function parseComponentBlock(compBlock) {
        // compBlock like "new CuiImageComponent { Color = ..., Sprite = ... }"
        const m = compBlock.match(/new\s+(\w+)\s*(?:\(\s*\))?\s*\{/);
        const type = m ? m[1] : '';
        const props = parseProps(compBlock.slice(compBlock.indexOf('{')));
        return { type, props };
    }

    function parseComponents(componentsRaw) {
        if (!componentsRaw) return [];
        // find all "new XxxComponent { ... }" or "new Xxx { ... }"
        const comps = [];
        const re = /\bnew\s+(\w+)\s*(?:\(\s*\))?\s*\{/g;
        let m;
        // We need to operate on the inner content of Components = { ... }
        let inner = componentsRaw;
        // If componentsRaw is "new Foo { ... }" single, keep as is; if "{ ... }", strip
        if (inner.trim().startsWith('{')) inner = inner.slice(1, -1);
        let cursor = 0;
        // find each new type
        const regex = /\bnew\s+(\w+)\s*(?:\(\s*\))?\s*\{/g;
        let match;
        const indices = [];
        while ((match = regex.exec(inner)) !== null) {
            indices.push({ type: match[1], idx: match.index });
        }
        for (let i = 0; i < indices.length; i++) {
            const start = indices[i].idx;
            const openBrace = inner.indexOf('{', start);
            const bal = extractBalanced(inner, openBrace);
            if (!bal) continue;
            const props = parseProps(bal);
            comps.push({ type: indices[i].type, props });
        }
        return comps;
    }

    function buildNodeFromRaw(kindHint, props, components, parentName, nameOverride, scope) {
        if (scope) CURRENT_SCOPE = scope;
        const M = window.CuiModel;
        if (!M) return null;

        const name = (nameOverride || '').trim() || smartStr(props.Name || '') || smartStr(props.name || '') || '';
        const rectComp = components.find(c => /recttransform/i.test(c.type)) || components.find(c => /rect/i.test(c.type));
        const rectProps = rectComp ? rectComp.props : {};

        // shorthand RectTransform = { ... } / RectTransform = new CuiRectTransformComponent { ... }
        const rtShort = parseShorthand(props.RectTransform);
        const rp = rtShort || rectProps || {};

        const node = M.createNode('panel', {
            name: name || M.genId('Cui'),
            layer: CUI_LAYERS.includes(parentName) ? parentName : 'Overlay'
        });

        const imgShort = parseShorthand(props.Image);
        if (imgShort) {
            node.image.enabled = true;
            node.image.color = smartStr(imgShort.color || imgShort.Color || '1 1 1 1', '1 1 1 1');
            node.image.sprite = smartStr(imgShort.sprite || imgShort.Sprite || '', '');
            node.image.material = smartStr(imgShort.material || imgShort.Material || '', '');
            node.cursorEnabled = props.CursorEnabled !== undefined ? smartStr(props.CursorEnabled, 'false') === 'true' : node.cursorEnabled;
        }
        if (props.CursorEnabled !== undefined && !imgShort) node.cursorEnabled = smartStr(props.CursorEnabled, 'false') === 'true';
        if (props.KeyboardEnabled !== undefined) node.keyboardEnabled = smartStr(props.KeyboardEnabled, 'false') === 'true';

        node.rect.anchorMin = smartStr(rp.anchormin || rp.AnchorMin || '0 0') || '0 0';
        node.rect.anchorMax = smartStr(rp.anchormax || rp.AnchorMax || '1 1') || '1 1';
        node.rect.offsetMin = smartStr(rp.offsetmin || rp.OffsetMin || '0 0') || '0 0';
        node.rect.offsetMax = smartStr(rp.offsetmax || rp.OffsetMax || '0 0') || '0 0';
        node.rect.rotation = smartNum(rp.rotation || rp.Rotation, 0);
        node.rect.pivot = smartStr(rp.pivot || rp.Pivot || '0.5 0.5') || '0.5 0.5';
        node.rect.setParent = smartStr(rp.setParent || rp.SetParent || '');
        node.rect.setTransformIndex = smartNum(rp.setTransformIndex || rp.SetTransformIndex, 0);

        if (props.DestroyUi) node.destroyUi = smartStr(props.DestroyUi);
        if (props.Update !== undefined) node.update = parseBool(props.Update, false);
        if (props.ActiveSelf !== undefined) node.activeSelf = parseBool(props.ActiveSelf, true);
        if (props.FadeOut !== undefined) node.fadeOut = smartNum(props.FadeOut, 0);

        // detect kind
        const hintKind = {
            CuiButton: 'button',
            CuiLabel: 'label',
            CuiText: 'label',
            CuiImage: 'image',
            CuiRawImage: 'rawimage',
            CuiInputField: 'input',
            CuiScrollView: 'scrollview',
            CuiCountdown: 'countdown',
            CuiPanel: 'panel'
        }[kindHint] || null;
        let kind = hintKind || 'panel';
        const imgComp = components.find(c => /imagecomponent/i.test(c.type) && !/raw/i.test(c.type));
        const rawComp = components.find(c => /rawimage/i.test(c.type));
        const txtComp = components.find(c => /textcomponent/i.test(c.type));
        const btnComp = components.find(c => /buttoncomponent/i.test(c.type));
        const inpComp = components.find(c => /inputfield/i.test(c.type));
        const cntComp = components.find(c => /countdown/i.test(c.type));
        const scrComp = components.find(c => /scrollview/i.test(c.type));
        const hlgComp = components.find(c => /horizontallayout/i.test(c.type));
        const vlgComp = components.find(c => /verticallayout/i.test(c.type));
        const glgComp = components.find(c => /gridlayout/i.test(c.type));

        if (scrComp) kind = 'scrollview';
        else if (hlgComp) kind = 'hlayout';
        else if (vlgComp) kind = 'vlayout';
        else if (glgComp) kind = 'gridlayout';
        else if (btnComp || kindHint === 'CuiButton') kind = 'button';
        else if (inpComp) kind = 'input';
        else if (cntComp) kind = 'countdown';
        else if (imgComp && smartNum(imgComp.props.itemid || imgComp.props.ItemId, 0)) kind = 'itemicon';
        else if (imgComp) kind = 'image';
        else if (rawComp) kind = 'rawimage';
        else if (txtComp && !imgComp && !btnComp) kind = 'label';

        // rebuild node kind by creating fresh? createNode already panel; change kind field
        node.kind = kind;

        // Apply component data using same mapping as importFromRustJson (manual)
        if (imgComp) {
            const p = imgComp.props;
            const itemId = smartNum(p.itemid || p.ItemId || p.itemID, 0);
            if (itemId) {
                node.itemIcon = {
                    enabled: true,
                    itemId,
                    shortname: (window.RUST_ITEMS || []).find(i => i.id === itemId)?.shortname || '',
                    skinId: smartNum(p.skinid || p.SkinId, 0),
                    color: smartStr(p.color || p.Color || '1 1 1 1') || '1 1 1 1',
                    ppuMultiplier: smartNum(p.ppuMultiplier || p.PixelsPerUnitMultiplier, 1) || 1,
                    fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
                };
                node.image.enabled = false;
            } else {
                node.image = {
                    enabled: true,
                    color: smartStr(p.color || p.Color || '1 1 1 1') || '1 1 1 1',
                    sprite: smartStr(p.sprite || p.Sprite || ''),
                    material: smartStr(p.material || p.Material || ''),
                    imageType: smartStr(p.imagetype || p.ImageType || 'Simple') || 'Simple',
                    slice: smartStr(p.slice || p.Slice || ''),
                    fillCenter: p.fillCenter !== undefined ? parseBool(p.fillCenter || p.FillCenter, true) : true,
                    ppuMultiplier: smartNum(p.ppuMultiplier || p.PixelsPerUnitMultiplier, 1) || 1,
                    fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
                };
            }
        }
        // CUI element shorthands: Button/Text/RawImage/InputField/ScrollView
        const btnShort = parseShorthand(props.Button);
        const textShort = parseShorthand(props.Text);
        const rawShort = parseShorthand(props.RawImage);
        const inputShort = parseShorthand(props.InputField);
        const scrollShort = parseShorthand(props.ScrollView);

        if (btnComp || btnShort || kindHint === 'CuiButton') {
            const p = btnComp ? btnComp.props : (btnShort || {});
            node.button = {
                enabled: true,
                color: smartStr(p.color || p.Color || p.normalColor || p.NormalColor || '0.4 0.4 0.4 1') || '0.4 0.4 0.4 1',
                command: smartStr(p.command || p.Command || ''),
                close: smartStr(p.close || p.Close || ''),
                sprite: smartStr(p.sprite || p.Sprite || ''),
                material: smartStr(p.material || p.Material || ''),
                imageType: smartStr(p.imagetype || p.ImageType || 'Simple') || 'Simple',
                normalColor: smartStr(p.normalColor || p.NormalColor || p.color || p.Color || '0.4 0.4 0.4 1') || '0.4 0.4 0.4 1',
                highlightedColor: smartStr(p.highlightedColor || p.HighlightedColor || ''),
                pressedColor: smartStr(p.pressedColor || p.PressedColor || ''),
                selectedColor: smartStr(p.selectedColor || p.SelectedColor || ''),
                disabledColor: smartStr(p.disabledColor || p.DisabledColor || ''),
                colorMultiplier: smartNum(p.colorMultiplier || p.ColorMultiplier, 1) || 1,
                fadeDuration: p.fadeDuration !== undefined ? smartNum(p.fadeDuration || p.FadeDuration, 0.1) : 0.1,
                interactable: p.interactable !== undefined ? parseBool(p.interactable || p.Interactable, true) : true,
                fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
            };
            if (kind !== 'button') node.button.enabled = false;
        }
        if (node.button && kind === 'button') node.button.enabled = true;

        if (txtComp || textShort) {
            const p = txtComp ? txtComp.props : (textShort || {});
            node.text = {
                enabled: true,
                text: smartStr(p.text || p.Text || ''),
                fontSize: smartNum(p.fontSize || p.FontSize, 14) || 14,
                font: smartStr(p.font || p.Font || 'assets/content/ui/fonts/robotocondensed-regular.ttf') || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                align: smartStr(p.align || p.Align || 'MiddleCenter') || 'MiddleCenter',
                color: smartStr(p.color || p.Color || '1 1 1 1') || '1 1 1 1',
                verticalOverflow: smartStr(p.verticalOverflow || p.VerticalOverflow || 'Truncate') || 'Truncate',
                fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
            };
        }
        if (rawComp || rawShort) {
            const p = rawComp ? rawComp.props : rawShort;
            node.rawImage = {
                enabled: true,
                color: smartStr(p.color || p.Color || '1 1 1 1') || '1 1 1 1',
                sprite: smartStr(p.sprite || p.Sprite || ''),
                material: smartStr(p.material || p.Material || ''),
                url: smartStr(p.url || p.Url || ''),
                png: smartStr(p.png || p.Png || ''),
                steamId: smartStr(p.steamId || p.SteamId || ''),
                fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
            };
        }
        if (inpComp || inputShort) {
            const p = inpComp ? inpComp.props : inputShort;
            node.input = {
                enabled: true,
                text: smartStr(p.text || p.Text || ''),
                fontSize: smartNum(p.fontSize || p.FontSize, 14) || 14,
                font: smartStr(p.font || p.Font || 'assets/content/ui/fonts/robotocondensed-regular.ttf') || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                align: smartStr(p.align || p.Align || 'MiddleLeft') || 'MiddleLeft',
                color: smartStr(p.color || p.Color || '1 1 1 1') || '1 1 1 1',
                charsLimit: smartNum(p.characterLimit || p.CharsLimit || p.CharacterLimit, 128) || 128,
                command: smartStr(p.command || p.Command || ''),
                lineType: smartStr(p.lineType || p.LineType || 'SingleLine') || 'SingleLine',
                readOnly: parseBool(p.readOnly || p.ReadOnly, false),
                isPassword: parseBool(p.isPassword || p.IsPassword, false),
                needsKeyboard: p.needsKeyboard !== undefined ? parseBool(p.needsKeyboard || p.NeedsKeyboard, true) : true,
                hudMenuInput: parseBool(p.hudMenuInput || p.HudMenuInput, false),
                autofocus: parseBool(p.autofocus || p.Autofocus, false),
                placeholderId: smartStr(p.placeholderId || p.PlaceholderId || ''),
                interactable: p.interactable !== undefined ? parseBool(p.interactable || p.Interactable, true) : true,
                fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
            };
        }
        if (cntComp) {
            const p = cntComp.props;
            node.countdown = {
                enabled: true,
                startTime: smartNum(p.startTime || p.StartTime, 60) || 60,
                endTime: smartNum(p.endTime || p.EndTime, 0),
                step: smartNum(p.step || p.Step, -1),
                interval: smartNum(p.interval || p.Interval, 1) || 1,
                timerFormat: smartStr(p.timerFormat || p.TimerFormat || 'MinutesSeconds') || 'MinutesSeconds',
                numberFormat: smartStr(p.numberFormat || p.NumberFormat || ''),
                destroyIfDone: parseBool(p.destroyIfDone || p.DestroyIfDone, false),
                command: smartStr(p.command || p.Command || ''),
                fadeIn: smartNum(p.fadeIn || p.FadeIn, 0)
            };
        }
        if (scrComp || scrollShort) {
            const p = scrComp ? scrComp.props : scrollShort;
            node.scrollView = {
                enabled: true,
                contentHeight: 600,
                contentWidth: 0,
                horizontal: parseBool(p.horizontal || p.Horizontal, false),
                vertical: p.vertical !== undefined ? parseBool(p.vertical || p.Vertical, true) : true,
                movementType: smartStr(p.movementType || p.MovementType || 'Elastic') || 'Elastic',
                elasticity: smartNum(p.elasticity || p.Elasticity, 0.1) || 0.1,
                inertia: p.inertia !== undefined ? parseBool(p.inertia || p.Inertia, true) : true,
                decelerationRate: smartNum(p.decelerationRate || p.DecelerationRate, 0.135) || 0.135,
                scrollSensitivity: smartNum(p.scrollSensitivity || p.ScrollSensitivity, 30) || 30,
                scrollbarSize: smartNum(p.size || p.Size, 4) || 4,
                handleColor: smartStr(p.handleColor || p.HandleColor || '0.7 0.7 0.7 0.5') || '0.7 0.7 0.7 0.5',
                highlightColor: smartStr(p.highlightColor || p.HighlightColor || '1 1 1 0.5') || '1 1 1 0.5',
                pressedColor: smartStr(p.pressedColor || p.PressedColor || '0.5 0.5 0.5 0.8') || '0.5 0.5 0.5 0.8',
                trackColor: smartStr(p.trackColor || p.TrackColor || '0 0 0 0.2') || '0 0 0 0.2',
                autoHide: parseBool(p.autoHide || p.AutoHide, false)
            };
        }
        // modifiers
        const outComp = components.find(c => /outline/i.test(c.type));
        const tipComp = components.find(c => /tooltip/i.test(c.type));
        const mskComp = components.find(c => /mask/i.test(c.type));
        const cgComp = components.find(c => /canvasgroup/i.test(c.type));
        const csfComp = components.find(c => /contentsizefitter/i.test(c.type));
        const leComp = components.find(c => /layoutelement/i.test(c.type));
        if (outComp) node.modifiers.outline = { enabled: true, color: smartStr(outComp.props.color || outComp.props.Color || '0 0 0 1') || '0 0 0 1', distance: smartStr(outComp.props.distance || outComp.props.Distance || '1 -1') || '1 -1', useGraphicAlpha: parseBool(outComp.props.useGraphicAlpha || outComp.props.UseGraphicAlpha, false) };
        if (tipComp) node.modifiers.tooltip = { enabled: true, text: smartStr(tipComp.props.text || tipComp.props.Text || ''), tooltipType: smartStr(tipComp.props.tooltipType || tipComp.props.TooltipType || 'Default') || 'Default', offset: smartStr(tipComp.props.offset || tipComp.props.Offset || '0 10') || '0 10', useCentre: tipComp.props.useCentre !== undefined ? parseBool(tipComp.props.useCentre || tipComp.props.UseCentre, true) : true, delay: smartStr(tipComp.props.delay || tipComp.props.Delay || 'Short') || 'Short', position: smartStr(tipComp.props.position || tipComp.props.Position || 'Auto') || 'Auto' };
        if (mskComp) node.modifiers.mask = { enabled: true, showMaskGraphic: parseBool(mskComp.props.showMaskGraphic || mskComp.props.ShowMaskGraphic, false) };
        if (cgComp) node.modifiers.canvasGroup = { enabled: true, alpha: smartNum(cgComp.props.alpha || cgComp.props.Alpha, 1), blocksRaycasts: cgComp.props.blocksRaycasts !== undefined ? parseBool(cgComp.props.blocksRaycasts || cgComp.props.BlocksRaycasts, true) : true, interactable: cgComp.props.interactable !== undefined ? parseBool(cgComp.props.interactable || cgComp.props.Interactable, true) : true, fade: smartStr(cgComp.props.fade || cgComp.props.Fade || '') };
        if (csfComp) node.modifiers.contentSizeFitter = { enabled: true, horizontalFit: smartStr(csfComp.props.horizontalFit || csfComp.props.HorizontalFit || 'PreferredSize') || 'PreferredSize', verticalFit: smartStr(csfComp.props.verticalFit || csfComp.props.VerticalFit || 'PreferredSize') || 'PreferredSize' };
        if (leComp) node.modifiers.layoutElement = { enabled: true, preferredWidth: smartNum(leComp.props.preferredWidth || leComp.props.PreferredWidth, -1), preferredHeight: smartNum(leComp.props.preferredHeight || leComp.props.PreferredHeight, -1), minWidth: smartNum(leComp.props.minWidth || leComp.props.MinWidth, -1), minHeight: smartNum(leComp.props.minHeight || leComp.props.MinHeight, -1), flexibleWidth: smartNum(leComp.props.flexibleWidth || leComp.props.FlexibleWidth, -1), flexibleHeight: smartNum(leComp.props.flexibleHeight || leComp.props.FlexibleHeight, -1), ignoreLayout: parseBool(leComp.props.ignoreLayout || leComp.props.IgnoreLayout, false) };

        // cursor/keyboard
        if (components.some(c => /needscursor/i.test(c.type))) node.cursorEnabled = true;
        if (components.some(c => /needskeyboard/i.test(c.type))) node.keyboardEnabled = true;

        if (hlgComp || vlgComp) {
            const lg = hlgComp || vlgComp;
            const p = lg.props;
            node.layoutGroup = {
                enabled: true,
                mode: hlgComp ? 'Horizontal' : 'Vertical',
                spacing: smartNum(p.spacing || p.Spacing, 0),
                padding: smartStr(p.padding || p.Padding || '0 0 0 0') || '0 0 0 0',
                childAlignment: smartStr(p.childAlignment || p.ChildAlignment || 'MiddleLeft') || 'MiddleLeft',
                childControlWidth: p.childControlWidth !== undefined ? parseBool(p.childControlWidth || p.ChildControlWidth, true) : true,
                childControlHeight: p.childControlHeight !== undefined ? parseBool(p.childControlHeight || p.ChildControlHeight, true) : true,
                childForceExpandWidth: parseBool(p.childForceExpandWidth || p.ChildForceExpandWidth, false),
                childForceExpandHeight: p.childForceExpandHeight !== undefined ? parseBool(p.childForceExpandHeight || p.ChildForceExpandHeight, true) : true
            };
        }
        if (glgComp) {
            const p = glgComp.props;
            node.layoutGroup = {
                enabled: true,
                mode: 'Grid',
                cellSize: smartStr(p.cellSize || p.CellSize || '100 100') || '100 100',
                gridSpacing: smartStr(p.spacing || p.Spacing || '5 5') || '5 5',
                padding: smartStr(p.padding || p.Padding || '0 0 0 0') || '0 0 0 0',
                childAlignment: smartStr(p.childAlignment || p.ChildAlignment || 'UpperLeft') || 'UpperLeft',
                startCorner: smartStr(p.startCorner || p.StartCorner || 'UpperLeft') || 'UpperLeft',
                startAxis: smartStr(p.startAxis || p.StartAxis || 'Horizontal') || 'Horizontal',
                constraint: smartStr(p.constraint || p.Constraint || 'FixedColumnCount') || 'FixedColumnCount',
                constraintCount: smartNum(p.constraintCount || p.ConstraintCount, 4) || 4
            };
        }

        if ((kind === 'button' || kind === 'label') && !txtComp && !textShort) {
            node.text.enabled = false;
            node.text.text = '';
        }
        // image enabled flag cleanup
        if (!imgComp && kind !== 'panel') {
            node.image.enabled = false;
        }

        return node;
    }

    // ── Custom helper-method support ─────────────────────────────────
    // Oxide plugins rarely write raw CuiElement blocks at the call site. They use
    // CreatePanel/CreateLabel/CreateButton/... helpers. We parse those method
    // signatures and map their parameters onto CUI properties instead of trying to
    // execute arbitrary C#.
    const UI_ELEMENT_RE = /\bnew\s+(?:CuiElement|CuiPanel|CuiButton|CuiLabel|CuiImage|CuiRawImage|CuiInputField|CuiScrollView|CuiText|CuiCountdown)\b/;
    const LEGACY_HELPER_NAMES = ['AddBox', 'AddBg', 'AddLabel', 'AddButton', 'AddRaw', 'AddItemIcon', 'AddInputField', 'AddHorizontalScroll', 'AddVerticalScroll'];
    const LEGACY_HELPER_RE = new RegExp('^(?:' + LEGACY_HELPER_NAMES.join('|') + ')$');
    const METHOD_KEYWORDS = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'using', 'lock', 'fixed', 'checked', 'unchecked', 'return', 'new', 'nameof', 'typeof', 'sizeof', 'default', 'throw', 'await', 'yield', 'get', 'set', 'add', 'remove', 'operator', 'base', 'this', 'do', 'else']);

    function escapeRegExp(value) {
        return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function removeRanges(source, ranges) {
        if (!ranges.length) return source;
        const sorted = [...ranges].sort((a, b) => b.start - a.start);
        let out = source;
        for (const range of sorted) {
            out = out.slice(0, range.start) + ' '.repeat(Math.max(0, range.end - range.start)) + out.slice(range.end);
        }
        return out;
    }

    function parseMethodParams(raw) {
        if (!raw || !raw.trim()) return [];
        const params = [];
        for (const item of splitTopLevel(raw)) {
            let text = item.trim();
            if (!text) continue;
            const equal = indexOfTopLevelEquals(text);
            let defaultExpr = null;
            if (equal >= 0) {
                defaultExpr = text.slice(equal + 1).trim();
                text = text.slice(0, equal).trim();
            }
            text = text.replace(/^(?:ref|out|in|params)\s+/, '').trim();
            const match = text.match(/([A-Za-z_]\w*)\s*$/);
            if (match) params.push({ name: match[1], defaultExpr });
        }
        return params;
    }

    function extractMethodDefinitions(source) {
        const methods = [];
        const re = /(?:^|[\r\n])\s*(?:(?:public|private|protected|internal|static|virtual|override|async|sealed|new|extern|unsafe|partial)\s+)*(?:(?:[A-Za-z_][\w<>,.\[\]?]*|\([^)]*\))\s+)?([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{/g;
        let match;
        while ((match = re.exec(source)) !== null) {
            const name = match[1];
            if (METHOD_KEYWORDS.has(name)) continue;
            const bodyStart = match.index + match[0].lastIndexOf('{');
            const body = extractBalanced(source, bodyStart);
            if (!body) continue;
            methods.push({
                name,
                params: parseMethodParams(match[2]),
                body: body.slice(1, -1),
                start: match.index,
                end: bodyStart + body.length
            });
            re.lastIndex = bodyStart + body.length;
        }
        return methods;
    }

    function methodHasUi(body) {
        return UI_ELEMENT_RE.test(body);
    }

    function bodyCallsName(body, name) {
        return new RegExp('\\b' + escapeRegExp(name) + '\\s*\\(', 'g').test(body);
    }

    function bodyCallsAnyHelper(body, names) {
        for (const name of names) {
            if (bodyCallsName(body, name)) return true;
        }
        return false;
    }

    function bindMethodScope(method, argsRaw, parentScope) {
        const scope = { ...parentScope };
        method.params.forEach((param, index) => {
            const raw = argsRaw[index] !== undefined ? argsRaw[index] : param.defaultExpr;
            if (raw === undefined || raw === null || raw === '') return;
            let value = evalExpr(raw, parentScope);
            if (value === undefined) {
                // Enum-like literals such as TextAnchor.UpperLeft have no runtime
                // binding; keep the last segment as the CUI value.
                const enumLike = raw.match(/^(?:[A-Za-z_]\w*\.)+([A-Za-z_]\w*)$/);
                if (enumLike) value = enumLike[1];
                else value = evalExprApprox(raw, parentScope);
            }
            if (value !== undefined) scope[param.name] = value;
        });
        return scope;
    }

    function collectUiMethods(methods, specs, helperNames) {
        const ui = new Map();
        const helperSet = new Set([...LEGACY_HELPER_NAMES, ...specs.keys(), ...helperNames]);

        for (const method of methods) {
            if (helperSet.has(method.name)) continue;
            if (methodHasUi(method.body) || bodyCallsAnyHelper(method.body, helperSet)) {
                ui.set(method.name, method);
            }
        }

        // Include coordinator methods called by UI builders (BuildRightWindow,
        // BuildMainPage, ...). Do not climb upwards to chat/console command methods.
        let changed = true;
        while (changed) {
            changed = false;
            for (const method of methods) {
                if (ui.has(method.name) || helperSet.has(method.name)) continue;
                for (const builder of ui.values()) {
                    if (builder.name !== method.name && bodyCallsName(builder.body, method.name)) {
                        ui.set(method.name, method);
                        changed = true;
                        break;
                    }
                }
            }
        }
        return ui;
    }

    function elementKindFromBody(body) {
        if (/new\s+CuiElementContainer\b/.test(body)) return 'container';
        if (/new\s+CuiButton\b/.test(body)) return 'button';
        if (/new\s+CuiLabel\b/.test(body)) return 'label';
        if (/new\s+CuiInputField\b/.test(body)) return 'input';
        if (/new\s+CuiScrollView\b/.test(body)) return 'scrollview';
        if (/new\s+CuiRawImage\b/.test(body)) return 'rawimage';
        if (/new\s+CuiImage\b/.test(body)) return 'image';
        if (/new\s+CuiPanel\b/.test(body)) return 'panel';
        if (/new\s+CuiElement\b/.test(body)) {
            if (/CuiRawImageComponent/i.test(body)) return 'rawimage';
            if (/CuiInputFieldComponent/i.test(body)) return 'input';
            if (/CuiScrollViewComponent/i.test(body)) return 'scrollview';
            if (/CuiButtonComponent/i.test(body)) return 'button';
            if (/CuiTextComponent/i.test(body)) return 'label';
            if (/CuiImageComponent/i.test(body)) return 'image';
            return 'panel';
        }
        return null;
    }

    function buildHelperSpec(method) {
        if (!methodHasUi(method.body)) return null;
        if (LEGACY_HELPER_RE.test(method.name)) return null;

        const kind = elementKindFromBody(method.body);
        if (!kind) return null;

        const elementCount = (method.body.match(UI_ELEMENT_RE) || []).length;
        if (kind !== 'container' && elementCount > 1) return null;

        const paramNames = new Set(method.params.map(p => p.name));
        const propMap = {};
        const assignRe = /\b([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\b/g;
        let match;
        while ((match = assignRe.exec(method.body)) !== null) {
            const prop = match[1].toLowerCase();
            const value = match[2];
            if (paramNames.has(value) && !propMap[prop]) propMap[prop] = value;
            else if (paramNames.has(value.split('.')[0]) && !propMap[prop]) propMap[prop] = value;
        }

        // Prefer an explicit `parent`/`parentName` parameter over the trailing-arg
        // heuristic, which otherwise mistakes the trailing `name` argument for the parent.
        const parentParam = method.params.find(p => /^parent(Name)?$/i.test(p.name));
        if (parentParam) propMap.parent = parentParam.name;
        if (!propMap.parent) {
            const trailingRe = /,\s*([A-Za-z_]\w*)\s*\)/g;
            while ((match = trailingRe.exec(method.body)) !== null) {
                if (paramNames.has(match[1])) { propMap.parent = match[1]; break; }
            }
        }

        if (kind === 'container') {
            const nameParam = method.params.find(p => /^(panelName|name|rootName|elementName|uiName)$/i.test(p.name));
            // A real container factory creates one root panel. A method that builds a
            // whole screen also starts with CuiElementContainer but must be parsed as
            // a normal UI builder instead.
            if (!nameParam || elementCount > 3) return null;
            propMap.name = nameParam.name;
            propMap.parent = null;
        } else if (!propMap.name) {
            const nameParam = method.params.find(p => /^(name|elementName|panelName|uiName)$/i.test(p.name));
            if (nameParam && new RegExp('\\b' + escapeRegExp(nameParam.name) + '\\b').test(method.body)) {
                propMap.name = nameParam.name;
            }
        }

        return { method, kind, propMap, isContainer: kind === 'container' };
    }

    function findHelperCalls(source, name) {
        const calls = [];
        const re = new RegExp('\\b' + escapeRegExp(name) + '\\s*\\(', 'g');
        let match;
        while ((match = re.exec(source)) !== null) {
            const open = source.indexOf('(', match.index);
            const balanced = extractBalanced(source, open);
            if (!balanced) { re.lastIndex = open + 1; continue; }
            const argsRaw = splitTopLevel(balanced.slice(1, -1)).map(arg => arg.replace(/^\s*(?:ref|out|in)\s+/, '').trim());
            calls.push({ index: match.index, argsRaw });
            re.lastIndex = open + balanced.length;
        }
        return calls;
    }

    function makeArgAccessor(method, argsRaw, scope) {
        const values = {};
        method.params.forEach((param, index) => {
            values[param.name] = argsRaw[index] !== undefined ? argsRaw[index] : param.defaultExpr;
        });
        // Resolve a prop that may be a bare param or a member access on it (`rect`,
        // `rect.BackgroundColor`), substituting the bound call-site argument.
        const rawOf = (name) => {
            if (name && name.includes('.')) {
                const paramName = name.split('.')[0];
                const argExpr = values[paramName];
                if (argExpr !== undefined && argExpr !== null) return argExpr + name.slice(paramName.length);
            }
            return values[name];
        };
        const raw = (name) => rawOf(name);
        const str = (name, def) => {
            const value = rawOf(name);
            return value === undefined || value === null ? def : smartStr(value, def);
        };
        const num = (name, def) => {
            const value = rawOf(name);
            return value === undefined || value === null ? def : smartNum(value, def);
        };
        const bool = (name, def) => {
            const value = rawOf(name);
            if (value === undefined || value === null) return def;
            const evaluated = evalExpr(value, scope);
            return typeof evaluated === 'boolean' ? evaluated : parseBool(value, def);
        };
        return { raw, str, num, bool, has: (name) => values[name] !== undefined && values[name] !== null };
    }

    function buildNodeFromHelperSpec(spec, argsRaw, scope) {
        const M = window.CuiModel;
        if (!M) return null;
        const method = spec.method;

        // Expand the real method body with bound arguments so computed geometry
        // (interpolation, local declarations, member access on config objects)
        // resolves through the evaluator. This covers config-driven factories such
        // as AddPanelFromConfig(elements, parent, name, settings) where the rect is
        // derived from a settings object rather than passed in directly.
        if (spec.kind !== 'container') {
            const childScope = bindMethodScope(method, argsRaw, scope);
            applyObjectAliases(method.body, childScope);
            applyLocalDeclarations(method.body, childScope);
            const body = selectActiveBranches(method.body, childScope);
            const blocks = findElementBlocks(body);
            if (blocks.length) {
                const block = blocks[0];
                const props = parseProps(block.block);
                const components = parseComponents(props.Components || props.components || '');
                let parentName = 'Overlay';
                let nameOverride = '';
                if (block.trailing) {
                    const trimmed = block.trailing.replace(/^\s*,\s*/, '').replace(/\)\s*$/, '');
                    const args = splitTopLevel(trimmed);
                    CURRENT_SCOPE = childScope;
                    if (args.length >= 1) parentName = smartStr(args[0], 'Overlay') || 'Overlay';
                    if (args.length >= 2) nameOverride = smartStr(args[1], '') || '';
                }
                const node = buildNodeFromRaw(block.kind, props, components, parentName, nameOverride, childScope);
                if (node) return { node, parentName };
            }
        }

        const args = makeArgAccessor(spec.method, argsRaw, scope);
        const prop = (key) => spec.propMap[key];
        const kind = spec.kind === 'container' ? 'panel' : spec.kind;
        const name = args.str(prop('name'), '') || M.genId('Cui');
        const parentName = spec.isContainer ? 'Overlay' : (args.str(prop('parent'), 'Overlay') || 'Overlay');
        const layer = CUI_LAYERS.includes(parentName) ? parentName : 'Overlay';
        const node = M.createNode(kind, { name, layer });

        node.rect.anchorMin = args.str(prop('anchormin'), '0 0') || '0 0';
        node.rect.anchorMax = args.str(prop('anchormax'), '1 1') || '1 1';
        node.rect.offsetMin = args.str(prop('offsetmin'), '0 0') || '0 0';
        node.rect.offsetMax = args.str(prop('offsetmax'), '0 0') || '0 0';
        node.rect.rotation = args.num(prop('rotation'), 0);
        node.rect.pivot = args.str(prop('pivot'), '0.5 0.5') || '0.5 0.5';
        node.rect.setParent = args.str(prop('setparent'), '');
        node.rect.setTransformIndex = args.num(prop('settransformindex'), 0);
        node.cursorEnabled = args.bool(prop('cursorenabled'), false);
        node.keyboardEnabled = args.bool(prop('keyboardenabled'), false);
        node.fadeOut = args.num(prop('fadeout'), 0);

        const color = args.str(prop('color'), '') || args.str(prop('textcolor'), '');
        const sprite = args.str(prop('sprite'), '');
        const material = args.str(prop('material'), '');
        const imageType = args.str(prop('imagetype'), '') || args.str(prop('type'), '');
        const fadeIn = args.num(prop('fadein'), 0);

        if (kind === 'panel' || kind === 'image') {
            node.image.enabled = true;
            if (color) node.image.color = color;
            if (sprite) node.image.sprite = sprite;
            if (material) node.image.material = material;
            if (imageType) node.image.imageType = imageType;
            node.image.slice = args.str(prop('slice'), '');
            node.image.png = args.str(prop('png'), '');
            node.image.fadeIn = fadeIn;

            const itemId = args.num(prop('itemid'), 0);
            if (itemId) {
                node.kind = 'itemicon';
                node.itemIcon = {
                    enabled: true,
                    itemId,
                    shortname: (window.RUST_ITEMS || []).find(i => i.id === itemId)?.shortname || '',
                    skinId: args.num(prop('skinid'), 0),
                    color: color || '1 1 1 1',
                    ppuMultiplier: args.num(prop('ppumultiplier'), 1) || 1,
                    fadeIn
                };
                node.image.enabled = false;
            }
        }

        if (kind === 'label') {
            node.text.enabled = true;
            node.text.text = args.str(prop('text'), '') || '';
            node.text.fontSize = args.num(prop('fontsize'), 14) || 14;
            node.text.font = args.str(prop('font'), node.text.font) || node.text.font;
            node.text.align = args.str(prop('align'), 'MiddleCenter') || 'MiddleCenter';
            if (color) node.text.color = color;
            node.text.verticalOverflow = args.str(prop('verticaloverflow'), 'Truncate') || 'Truncate';
            node.text.fadeIn = fadeIn;
        }

        if (kind === 'button') {
            node.button.enabled = true;
            if (color) node.button.color = color;
            if (color) node.button.normalColor = color;
            if (args.has(prop('normalcolor'))) node.button.normalColor = args.str(prop('normalcolor'), node.button.normalColor) || node.button.normalColor;
            node.button.highlightedColor = args.str(prop('highlightedcolor'), '');
            node.button.pressedColor = args.str(prop('pressedcolor'), '');
            node.button.selectedColor = args.str(prop('selectedcolor'), '');
            node.button.disabledColor = args.str(prop('disabledcolor'), '');
            node.button.command = args.str(prop('command'), '');
            node.button.close = args.str(prop('close'), '');
            if (sprite) node.button.sprite = sprite;
            if (material) node.button.material = material;
            if (imageType) node.button.imageType = imageType;
            node.button.colorMultiplier = args.num(prop('colormultiplier'), 1) || 1;
            node.button.fadeDuration = args.num(prop('fadeduration'), 0.1);
            node.button.interactable = args.bool(prop('interactable'), true);
            node.button.fadeIn = fadeIn;
            node.text.enabled = true;
            node.text.text = args.str(prop('text'), '') || '';
            node.text.fontSize = args.num(prop('fontsize'), 14) || 14;
            node.text.font = args.str(prop('font'), node.text.font) || node.text.font;
            node.text.align = args.str(prop('align'), 'MiddleCenter') || 'MiddleCenter';
            node.text.color = args.str(prop('textcolor'), '') || '1 1 1 1';
        }

        if (kind === 'rawimage') {
            node.rawImage = {
                ...node.rawImage,
                enabled: true,
                color: color || '1 1 1 1',
                sprite,
                material,
                url: args.str(prop('url'), ''),
                png: args.str(prop('png'), ''),
                steamId: args.str(prop('steamid'), ''),
                fadeIn
            };
            node.image.enabled = false;
        }

        if (kind === 'input') {
            node.input.enabled = true;
            node.input.text = args.str(prop('text'), '') || '';
            node.input.fontSize = args.num(prop('fontsize'), 14) || 14;
            node.input.font = args.str(prop('font'), node.input.font) || node.input.font;
            node.input.align = args.str(prop('align'), 'MiddleLeft') || 'MiddleLeft';
            if (color) node.input.color = color;
            node.input.charsLimit = args.num(prop('characterlimit'), args.num(prop('charslimit'), 128)) || 128;
            node.input.command = args.str(prop('command'), '');
            node.input.lineType = args.str(prop('linetype'), 'SingleLine') || 'SingleLine';
            node.input.readOnly = args.bool(prop('readonly'), false);
            node.input.isPassword = args.bool(prop('ispassword'), false);
            node.input.needsKeyboard = args.bool(prop('needskeyboard'), true);
            node.input.hudMenuInput = args.bool(prop('hudmenuinput'), false);
            node.input.autofocus = args.bool(prop('autofocus'), false);
            node.input.placeholderId = args.str(prop('placeholderid'), '');
            node.input.interactable = args.bool(prop('interactable'), true);
            node.input.fadeIn = fadeIn;
        }

        if (kind === 'scrollview') {
            node.scrollView.enabled = true;
            node.scrollView.horizontal = args.bool(prop('horizontal'), false);
            node.scrollView.vertical = args.bool(prop('vertical'), true);
            node.scrollView.movementType = args.str(prop('movementtype'), 'Elastic') || 'Elastic';
            node.scrollView.elasticity = args.num(prop('elasticity'), 0.1) || 0.1;
            node.scrollView.inertia = args.bool(prop('inertia'), true);
            node.scrollView.decelerationRate = args.num(prop('decelerationrate'), 0.135) || 0.135;
            node.scrollView.scrollSensitivity = args.num(prop('scrollsensitivity'), 30) || 30;
            node.scrollView.scrollbarSize = args.num(prop('size'), 4) || 4;
        }

        return { node, parentName };
    }

    function parseHelperSpecCalls(source, specs, scope) {
        const out = [];
        for (const spec of specs.values()) {
            for (const call of findHelperCalls(source, spec.method.name)) {
                const nodeInfo = buildNodeFromHelperSpec(spec, call.argsRaw, scope);
                if (nodeInfo) out.push({ ...nodeInfo, index: call.index });
            }
        }
        return out;
    }

    function findKeywordOutside(text, keyword, start) {
        let inStr = false;
        let inLineComment = false;
        let inBlockComment = false;
        for (let i = start; i < text.length; i++) {
            const ch = text[i];
            if (inLineComment) { if (ch === '\n') inLineComment = false; continue; }
            if (inBlockComment) { if (ch === '*' && text[i + 1] === '/') { inBlockComment = false; i++; } continue; }
            if (inStr) {
                if (ch === '\\') { i++; continue; }
                if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; continue; }
            if (ch === '/' && text[i + 1] === '/') { inLineComment = true; i++; continue; }
            if (ch === '/' && text[i + 1] === '*') { inBlockComment = true; i++; continue; }
            if (text.startsWith(keyword, i)) {
                const before = i > 0 ? text[i - 1] : '';
                const after = text[i + keyword.length] || '';
                if (!/[A-Za-z0-9_$]/.test(before) && !/[A-Za-z0-9_$]/.test(after)) return i;
            }
        }
        return -1;
    }

    function findStatementEnd(text, start) {
        let depth = 0;
        let inStr = false;
        for (let i = start; i < text.length; i++) {
            const ch = text[i];
            if (inStr) {
                if (ch === '\\') { i++; continue; }
                if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; continue; }
            if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
            if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
            if (ch === ';' && depth === 0) return i + 1;
        }
        return text.length;
    }

    function selectActiveBranches(text, scope) {
        let out = '';
        let i = 0;
        while (i < text.length) {
            const ifIndex = findKeywordOutside(text, 'if', i);
            if (ifIndex < 0) {
                out += text.slice(i);
                break;
            }
            out += text.slice(i, ifIndex);
            const open = text.indexOf('(', ifIndex);
            const conditionBalanced = open >= 0 ? extractBalanced(text, open) : null;
            if (!conditionBalanced) {
                out += text.slice(ifIndex);
                break;
            }

            const condition = conditionBalanced.slice(1, -1);
            let cursor = open + conditionBalanced.length;
            while (/\s/.test(text[cursor] || '')) cursor++;

            let consequent = '';
            let consequentEnd = cursor;
            if (text[cursor] === '{') {
                const block = extractBalanced(text, cursor);
                if (block) {
                    consequent = block;
                    consequentEnd = cursor + block.length;
                }
            } else {
                consequentEnd = findStatementEnd(text, cursor);
                consequent = text.slice(cursor, consequentEnd);
            }

            cursor = consequentEnd;
            while (/\s/.test(text[cursor] || '')) cursor++;
            let elseClause = '';
            let end = cursor;
            if (text.startsWith('else', cursor)) {
                let elseStart = cursor + 4;
                while (/\s/.test(text[elseStart] || '')) elseStart++;
                if (text[elseStart] === '{') {
                    const block = extractBalanced(text, elseStart);
                    if (block) {
                        elseClause = block;
                        end = elseStart + block.length;
                    }
                } else if (findKeywordOutside(text, 'if', elseStart) === elseStart) {
                    // else-if chain: keep the rest of the chain as the else branch.
                    elseClause = text.slice(elseStart);
                    end = text.length;
                } else {
                    const statementEnd = findStatementEnd(text, elseStart);
                    elseClause = text.slice(elseStart, statementEnd);
                    end = statementEnd;
                }
            }

            const evaluated = evalExpr(condition, scope);
            const chooseConsequent = evaluated === undefined ? true : Boolean(evaluated);
            if (chooseConsequent) {
                if (consequent) out += selectActiveBranches(consequent, scope);
            } else if (elseClause) {
                out += selectActiveBranches(elseClause, scope);
            }
            i = end;
        }
        return out;
    }

    function expandUiMethod(method, scope, depth, stack, parsed, specs, uiMethods, helperSet, baseIndex) {
        if (depth > 12 || stack.has(method.name)) return;
        const nextStack = new Set(stack);
        nextStack.add(method.name);
        CURRENT_SCOPE = scope;

        const rawBody = method.body;
        const base = baseIndex !== undefined ? baseIndex : method.start;
        applyObjectAliases(rawBody, scope);
        applyLocalDeclarations(rawBody, scope);
        const body = selectActiveBranches(rawBody, scope);
        const noLoops = removeLoopBodies(body);

        for (const block of findElementBlocks(noLoops)) {
            const props = parseProps(block.block);
            const components = parseComponents(props.Components || props.components || '');
            let parentName = smartStr(props.Parent || props.parent || 'Overlay', 'Overlay', scope) || 'Overlay';
            let nameOverride = smartStr(props.Name || props.name || '', '', scope) || '';
            if (block.trailing) {
                const containerTrailing = block.trailing.match(/^\s*,\s*new\s+CuiElement\s*(?:\(\s*\))?\s*\.\s*Parent\s*=\s*([^,}]+?)\s*,\s*([^,}]+)/);
                if (containerTrailing) {
                    const p = smartStr(containerTrailing[1], '', scope);
                    const n = smartStr(containerTrailing[2], '', scope);
                    if (p) parentName = p;
                    if (n) nameOverride = n;
                } else {
                    const trimmed = block.trailing.replace(/^\s*,\s*/, '').replace(/\)\s*$/, '');
                    const args = splitTopLevel(trimmed);
                    if (args.length >= 1) {
                        const p = smartStr(args[0], '', scope);
                        if (p) parentName = p;
                    }
                    if (args.length >= 2) {
                        const n = smartStr(args[1], '', scope);
                        if (n) nameOverride = n;
                    }
                }
            }
            const node = buildNodeFromRaw(block.kind, props, components, parentName, nameOverride, scope);
            if (node) parsed.push({ node, parentName, index: base + block.index });
        }

        for (const helper of parseHelperCalls(noLoops, scope)) {
            parsed.push({ ...helper, index: base + (helper.index || 0) });
        }
        CURRENT_SCOPE = scope;
        for (const helper of parseForeachLoops(body, scope)) {
            parsed.push({ ...helper, index: base + (helper.index || 0) });
        }
        CURRENT_SCOPE = scope;
        for (const helper of parseHelperSpecCalls(noLoops, specs, scope)) {
            parsed.push({ ...helper, index: base + (helper.index || 0) });
        }

        for (const callee of uiMethods.values()) {
            if (callee.name === method.name || helperSet.has(callee.name)) continue;
            if (!bodyCallsName(noLoops, callee.name)) continue;
            for (const call of findHelperCalls(noLoops, callee.name)) {
                const childScope = bindMethodScope(callee, call.argsRaw, scope);
                expandUiMethod(callee, childScope, depth + 1, nextStack, parsed, specs, uiMethods, helperSet, base + call.index);
            }
        }
    }

    function parseRawBlocks(source) {
        const M = window.CuiModel;
        if (!M) return { roots: [], warnings: ['CuiModel недоступен'] };
        const scope = buildScope(source);
        CURRENT_SCOPE = scope;

        // Find custom UI helper methods (CreatePanel, CreateLabel, CreateButton,
        // LoadImage, CreateElementContainer, ...). Their definitions are templates,
        // not live UI; remove them from the source and expand every call site.
        const methods = extractMethodDefinitions(source);
        const specs = new Map();
        const helperRanges = [];
        const helperNames = new Set();
        const unhandledHelpers = [];
        for (const method of methods) {
            if (!methodHasUi(method.body) && !bodyCallsAnyHelper(method.body, LEGACY_HELPER_NAMES)) continue;
            const outsideSource = source.slice(0, method.start) + ' '.repeat(Math.max(0, method.end - method.start)) + source.slice(method.end);
            const callRe = new RegExp('\\b' + escapeRegExp(method.name) + '\\s*\\(', 'g');
            const called = callRe.test(outsideSource);
            const hasContainerParam = method.params.some(param => /container/i.test(param.name));
            const elementCount = (method.body.match(UI_ELEMENT_RE) || []).length;
            const spec = buildHelperSpec(method);
            const isLegacyHelper = LEGACY_HELPER_NAMES.includes(method.name);
            const helperNamed = /^(Create|Add|Load|Make|Spawn|Set|Update|Refresh|Apply)/.test(method.name);
            const simpleHelper = helperNamed && Boolean(spec) && (spec.kind === 'container' || elementCount <= 1);
            const isHelper = isLegacyHelper || hasContainerParam || (called && simpleHelper);
            if (!isHelper) continue; // screen builder or uncalled main method: parsed by the expander
            helperRanges.push({ start: method.start, end: method.end });
            helperNames.add(method.name);
            if (spec && called) specs.set(method.name, spec);
            else if (called && !spec && !isLegacyHelper) unhandledHelpers.push(method.name);
        }

        const helperSet = new Set([...LEGACY_HELPER_NAMES, ...specs.keys(), ...helperNames]);
        const uiMethods = collectUiMethods(methods, specs, helperNames);
        const uiRanges = [...uiMethods.values()].map(method => ({ start: method.start, end: method.end }));
        const directSource = removeRanges(source, [...helperRanges, ...uiRanges]);

        const parsed = [];
        const blocks = findElementBlocks(directSource);

        for (const b of blocks) {
            const props = parseProps(b.block);
            const componentsRaw = props.Components || props.components || '';
            const components = parseComponents(componentsRaw);
            let parentName = smartStr(props.Parent || props.parent || 'Overlay', 'Overlay', scope) || 'Overlay';
            let nameOverride = smartStr(props.Name || props.name || '', '', scope) || '';
            if (b.trailing) {
                const containerTrailing = b.trailing.match(/^\s*,\s*new\s+CuiElement\s*(?:\(\s*\))?\s*\.\s*Parent\s*=\s*([^,}]+?)\s*,\s*([^,}]+)/);
                if (containerTrailing) {
                    const p = smartStr(containerTrailing[1], '', scope);
                    const n = smartStr(containerTrailing[2], '', scope);
                    if (p) parentName = p;
                    if (n) nameOverride = n;
                } else {
                    const trimmed = b.trailing.replace(/^\s*,\s*/, '').replace(/\)\s*$/, '');
                    const args = splitTopLevel(trimmed);
                    if (args.length >= 1) {
                        const p = smartStr(args[0], '', scope);
                        if (p) parentName = p;
                    }
                    if (args.length >= 2) {
                        const n = smartStr(args[1], '', scope);
                        if (n) nameOverride = n;
                    }
                }
            }
            const node = buildNodeFromRaw(b.kind, props, components, parentName, nameOverride, scope);
            if (!node) continue;
            parsed.push({ node, parentName, index: b.index });
        }

        // Legacy helper-method based calls (AddBox, AddBg, ...).
        const sourceNoLoops = removeLoopBodies(directSource);
        const sourceNoHelpers = stripHelperMethods(sourceNoLoops);
        const topHelpers = parseHelperCalls(sourceNoHelpers, scope);
        for (const hc of topHelpers) { parsed.push(hc); }

        // Signature-driven helper calls (CreatePanel/CreateLabel/...).
        const specHelpers = parseHelperSpecCalls(directSource, specs, scope);
        for (const hc of specHelpers) { parsed.push(hc); }

        const loopHelpers = parseForeachLoops(directSource, scope);
        for (const lc of loopHelpers) { parsed.push(lc); }

        // Expand UI builder methods recursively so method parameters such as
        // `parent`, `box`, `x`, `w` are bound to the real call-site values.
        const uiCalled = new Set();
        for (const caller of uiMethods.values()) {
            for (const callee of uiMethods.values()) {
                if (caller.name !== callee.name && bodyCallsName(caller.body, callee.name)) {
                    uiCalled.add(callee.name);
                }
            }
        }
        const layerLiteral = /"(?:Overall|OverlayNonScaled|Overlay|Hud\.Menu|Hud|UnderNonScaled|Under)"/;
        let entries = [...uiMethods.values()].filter(method => !uiCalled.has(method.name) && layerLiteral.test(method.body));
        if (!entries.length) entries = [...uiMethods.values()].filter(method => !uiCalled.has(method.name));
        if (!entries.length) entries = [...uiMethods.values()];
        entries.sort((a, b) => a.start - b.start);
        for (const entry of entries) {
            expandUiMethod(entry, { ...scope }, 0, new Set(), parsed, specs, uiMethods, helperSet, entry.start);
        }

        parsed.sort((a, b) => (a.index ?? Number.MAX_SAFE_INTEGER) - (b.index ?? Number.MAX_SAFE_INTEGER));

        // CUI requires unique names. Plugins often ship several screen variants that
        // all use the same root name (RB_MAIN, ...). Alias duplicates in source order
        // so variants stay separate instead of being merged into one broken tree.
        const usedNames = new Set();
        const nameAliases = new Map();
        const layerNames = new Set(CUI_LAYERS);
        for (const item of parsed) {
            if (item.parentName && !layerNames.has(item.parentName) && nameAliases.has(item.parentName)) {
                item.parentName = nameAliases.get(item.parentName);
            }
            const original = item.node.name || M.genId('Cui');
            if (usedNames.has(original)) {
                let index = 2;
                while (usedNames.has(`${original}_${index}`)) index++;
                const alias = `${original}_${index}`;
                item.node.name = alias;
                nameAliases.set(original, alias);
                usedNames.add(alias);
            } else {
                item.node.name = original;
                nameAliases.set(original, original);
                usedNames.add(original);
            }
        }

        // Register every node before linking, so children can reference parents that
        // were produced later by helper parsing (AddBg/AddLabel/loops).
        const byName = new Map();
        for (const item of parsed) {
            if (item.node.name && !byName.has(item.node.name)) byName.set(item.node.name, item);
        }

        const roots = [];
        for (const { node, parentName } of parsed) {
            if (!parentName || CUI_LAYERS.includes(parentName)) {
                roots.push(node);
            } else if (byName.has(parentName)) {
                const parentNode = byName.get(parentName).node;
                const isTextOnly = node.text?.enabled && !node.image.enabled && !node.rawImage.enabled && !node.itemIcon.enabled && !node.button.enabled && !node.input.enabled && !node.countdown.enabled && !node.scrollView.enabled && !node.layoutGroup.enabled;
                if (isTextOnly && parentNode.button?.enabled) {
                    parentNode.text = JSON.parse(JSON.stringify(node.text));
                    parentNode.text.enabled = true;
                    continue;
                }
                const isModifierOnly = !node.image.enabled && !node.rawImage.enabled && !node.itemIcon.enabled && !node.text.enabled && !node.button.enabled && !node.input.enabled && !node.countdown.enabled && !node.scrollView.enabled && !node.layoutGroup.enabled;
                if (isModifierOnly && (node.cursorEnabled || node.keyboardEnabled)) {
                    if (node.cursorEnabled) parentNode.cursorEnabled = true;
                    if (node.keyboardEnabled) parentNode.keyboardEnabled = true;
                    continue;
                }
                parentNode.children.push(node);
            } else {
                roots.push(node);
            }
        }

        const warnings = [];
        if (!parsed.length) {
            warnings.push('Не найдено блоков CuiElement/CuiButton/CuiImage или helper-вызовов в коде.');
        }
        for (const name of [...new Set(unhandledHelpers)]) {
            warnings.push(`Helper-метод "${name}" создаёт несколько CUI-элементов и пока не разобран полностью.`);
        }
        return { roots, warnings };
    }

    // ── CuiBuilder format best-effort ─────────────────────────────────
    function parseCuiBuilder(source) {
        const M = window.CuiModel;
        if (!M) return { roots: [], warnings: ['CuiModel недоступен'] };
        // Find CuiBuilder.Panel/Button/... calls
        const calls = [];
        const re = /CuiBuilder\.\w+\s*\(/g;
        let m;
        while ((m = re.exec(source)) !== null) {
            const openIdx = source.indexOf('(', m.index);
            const bal = extractBalanced(source, openIdx);
            if (!bal) continue;
            calls.push(bal);
            re.lastIndex = openIdx + bal.length;
        }
        // This is very heuristic; we extract name from second/third arg when possible.
        const nodes = [];
        for (const call of calls) {
            const inner = call.slice(1, -1);
            const args = splitTopLevel(inner);
            // Heuristic: find a string arg that looks like a name (not color, not anchor)
            let name = '';
            let parent = 'Overlay';
            for (const a of args) {
                const s = smartStr(a);
                if (!s) continue;
                if (CUI_LAYERS.includes(s)) { parent = s; continue; }
                if (/^\d+(\.\d+)?( \d+(\.\d+)?)?$/.test(s)) continue; // anchor/offset
                if (/^\d+(\.\d+)? \d+(\.\d+)? \d+(\.\d+)? \d+(\.\d+)?$/.test(s)) continue; // color
                if (!name) name = s;
            }
            if (name) {
                const node = M.createNode('panel', { name, layer: parent });
                node.image.enabled = true;
                node.image.color = '1 1 1 1';
                nodes.push(node);
            }
        }
        const warnings = calls.length
            ? ['Формат CuiBuilder распознан частично: восстановлены только имена панелей/кнопок, геометрия может отличаться. Для точного импорта используйте встроенный маркер RUST_CUI_STUDIO_JSON.']
            : ['Вызовы CuiBuilder не найдены.'];
        // Build flat roots (no hierarchy info available)
        const roots = nodes.filter((_, i) => i === 0 ? true : false).concat(nodes.slice(1));
        // Heuristic: if multiple nodes, make first root and rest children? Keep flat roots to avoid wrong nesting.
        return { roots: nodes.length ? [nodes[0]] : [], warnings };
    }

    // ── Screen summaries ──────────────────────────────────────────────
    function countNodes(node) {
        if (!node) return 0;
        let count = 1;
        const children = Array.isArray(node.children) ? node.children : [];
        for (const child of children) count += countNodes(child);
        return count;
    }

    function summarizeScreens(roots) {
        const list = Array.isArray(roots) ? roots : [];
        return list.map((root, index) => {
            const name = String(root?.name || `Screen_${index + 1}`);
            const variantMatch = name.match(/^(.*?)_(\d+)$/);
            return {
                id: root?.id || `root_${index}`,
                name,
                kind: root?.kind || 'panel',
                layer: root?.layer || 'Overlay',
                nodeCount: countNodes(root),
                isVariant: Boolean(variantMatch),
                variantOf: variantMatch ? variantMatch[1] : null,
                rect: root?.rect ? {
                    anchorMin: root.rect.anchorMin,
                    anchorMax: root.rect.anchorMax,
                    offsetMin: root.rect.offsetMin,
                    offsetMax: root.rect.offsetMax
                } : null
            };
        });
    }

    function withScreens(result) {
        return { ...result, screens: summarizeScreens(result.roots) };
    }

    // ── Public API ────────────────────────────────────────────────────
    function importFromCSharp(source) {
        const text = String(source || '');
        const warnings = [];
        let roots = null;
        let format = 'none';

        // 1. embedded marker
        const markerJson = tryMarker(text);
        if (markerJson) {
            try {
                if (window.CuiModel && typeof window.CuiModel.importFromRustJson === 'function' && Array.isArray(markerJson)) {
                    roots = window.CuiModel.importFromRustJson(JSON.stringify(markerJson));
                    format = 'marker';
                }
            } catch (e) {
                warnings.push('Маркер найден, но JSON не разобран: ' + e.message);
            }
        }

        // 2. JSON strings in code
        if (!roots) {
            const jsonArr = tryJsonStrings(text);
            if (jsonArr) {
                try {
                    roots = window.CuiModel.importFromRustJson(JSON.stringify(jsonArr));
                    format = 'json-string';
                } catch (e) {
                    warnings.push('JSON-строка найдена, но не разобрана: ' + e.message);
                }
            }
        }

        // 3. raw CuiElement blocks
        if (!roots) {
            const raw = parseRawBlocks(text);
            if (raw.roots && raw.roots.length) {
                roots = raw.roots;
                format = 'raw';
                warnings.push(...raw.warnings);
            } else {
                warnings.push(...raw.warnings);
            }
        }

        // 4. CuiBuilder
        if (!roots || !roots.length) {
            const cb = parseCuiBuilder(text);
            if (cb.roots && cb.roots.length) {
                roots = cb.roots;
                format = 'cuibuilder';
                warnings.push(...cb.warnings);
            } else {
                warnings.push(...cb.warnings);
            }
        }

        if (!roots || !roots.length) {
            roots = [];
            if (!warnings.length) warnings.push('Не удалось извлечь дизайн: формат не распознан. Вставьте CUI JSON через «Импорт JSON».');
        }

        const pluginName = extractPluginName(text);
        const chatCommand = extractChatCommand(text);

        return withScreens({ roots, warnings, format, pluginName, chatCommand });
    }

    function importFromText(source, fileName) {
        const text = String(source || '');
        const name = String(fileName || '').toLowerCase();
        if (name.endsWith('.json') || name.endsWith('.rcui.json')) {
            try {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed)) {
                    const roots = window.CuiModel.importFromRustJson(text);
                    return withScreens({ roots, warnings: [], format: 'json', pluginName: '', chatCommand: '' });
                }
                if (parsed && parsed.roots) {
                    return withScreens({ roots: parsed.roots, warnings: [], format: 'project', pluginName: parsed.pluginName || '', chatCommand: parsed.chatCommand || '' });
                }
            } catch (e) {
                // fall through to cs importer
            }
        }
        return importFromCSharp(text);
    }

    return { importFromCSharp, importFromText, summarizeScreens, extractBalanced, parseProps, splitTopLevel, buildScope, evalExpr, evenCeil, calcPos };
})();
