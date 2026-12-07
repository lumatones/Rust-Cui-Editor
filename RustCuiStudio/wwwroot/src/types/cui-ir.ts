export interface CuiRect {
    anchorMin: string;
    anchorMax: string;
    offsetMin: string;
    offsetMax: string;
}

export interface CuiPanelComponent {
    enabled: boolean;
    color?: string;
    cursorEnabled?: boolean;
    keyboardEnabled?: boolean;
}

export interface CuiImageComponent {
    enabled: boolean;
    color?: string;
    sprite?: string;
    material?: string;
    imageType?: 'Simple' | 'Sliced' | 'Tiled' | 'Filled' | string;
    slice?: string;
    ppuMultiplier?: number;
    fillMethod?: string;
    fillOrigin?: number;
    fillAmount?: number;
    fillClockwise?: boolean;
    fadeIn?: number;
}

export interface CuiTextComponent {
    enabled: boolean;
    text: string;
    fontSize: number;
    font?: string;
    align?: string;
    color?: string;
    verticalOverflow?: string;
    fadeIn?: number;
}

export interface CuiButtonComponent {
    enabled: boolean;
    command?: string;
    close?: string;
    color?: string;
    normalColor?: string;
    highlightedColor?: string;
    pressedColor?: string;
    disabledColor?: string;
    sprite?: string;
    material?: string;
    imageType?: string;
    switchTarget?: string;
    tabGroup?: string;
    fadeIn?: number;
}

export interface CuiInputComponent {
    enabled: boolean;
    text?: string;
    fontSize?: number;
    font?: string;
    align?: string;
    color?: string;
    charsLimit?: number;
    command?: string;
    isPassword?: boolean;
    readOnly?: boolean;
    needsKeyboard?: boolean;
    lineType?: string;
    autofocus?: boolean;
}

export interface CuiItemIconComponent {
    enabled: boolean;
    itemId: number;
    shortname?: string;
    skinId?: number;
    color?: string;
    ppuMultiplier?: number;
    fadeIn?: number;
}

export interface CuiRawImageComponent {
    enabled: boolean;
    url?: string;
    png?: string;
    imageLibKey?: string;
    sprite?: string;
    material?: string;
    color?: string;
    fadeIn?: number;
}

export interface CuiCountdownComponent {
    enabled: boolean;
    text?: string;
    fontSize?: number;
    align?: string;
    color?: string;
    startTime?: number;
    endTime?: number;
    step?: number;
    interval?: number;
    command?: string;
    fadeIn?: number;
}

export interface CuiScrollViewComponent {
    enabled: boolean;
    vertical?: boolean;
    horizontal?: boolean;
    movementType?: string;
    elasticity?: number;
    inertia?: boolean;
    decelerationRate?: number;
    scrollSensitivity?: number;
    contentTransform?: Partial<CuiRect>;
}

export interface CuiOutlineComponent {
    enabled: boolean;
    color?: string;
    distance?: string;
    useGraphicAlpha?: boolean;
}

export interface CuiNode {
    id: string;
    name: string;
    type: string;
    layer?: string;
    visible?: boolean;
    locked?: boolean;
    prefabId?: string;
    prefabVariant?: string;
    rect: CuiRect;
    panel?: CuiPanelComponent;
    image?: CuiImageComponent;
    text?: CuiTextComponent;
    button?: CuiButtonComponent;
    input?: CuiInputComponent;
    itemIcon?: CuiItemIconComponent;
    rawImage?: CuiRawImageComponent;
    countdown?: CuiCountdownComponent;
    scrollView?: CuiScrollViewComponent;
    outline?: CuiOutlineComponent;
    children: CuiNode[];
}

export interface CuiScreen {
    id: string;
    name: string;
    rootId: string;
    nodeCount: number;
}

export interface CuiAsset {
    key: string;
    url?: string;
    base64?: string;
    width?: number;
    height?: number;
}

export interface CuiPrefabVariant {
    name: string;
    overrides: Record<string, string | number | boolean>;
}

export interface CuiPrefab {
    id: string;
    name: string;
    template: CuiNode;
    variants: CuiPrefabVariant[];
}

export interface CuiDocument {
    version: number;
    pluginName: string;
    chatCommand: string;
    roots: CuiNode[];
    assets: CuiAsset[];
    prefabs?: CuiPrefab[];
}

export interface SourceSpan {
    line: number;
    column?: number;
    endLine?: number;
}

export interface ImportWarning {
    message: string;
    nodeId?: string;
    nodeName?: string;
    span?: SourceSpan;
    severity?: 'info' | 'warning' | 'error';
}

export interface ImportResult {
    format: string;
    pluginName: string;
    chatCommand: string;
    roots: CuiNode[];
    screens: CuiScreen[];
    warnings: (string | ImportWarning)[];
}
