export interface PixelBox {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface SnapGuide {
    axis: 'x' | 'y';
    pos: number;
}

export function clampBox(box: PixelBox, minSize = 4): PixelBox {
    return {
        x: Math.round(box.x),
        y: Math.round(box.y),
        w: Math.max(minSize, Math.round(box.w)),
        h: Math.max(minSize, Math.round(box.h))
    };
}

export function computeSnap(
    moving: PixelBox,
    siblings: PixelBox[],
    parentBox: PixelBox,
    threshold = 5
): { box: PixelBox; guides: SnapGuide[] } {
    const guides: SnapGuide[] = [];
    let { x, y } = moving;
    const { w, h } = moving;

    const xTargets = [parentBox.x, parentBox.x + parentBox.w / 2, parentBox.x + parentBox.w];
    const yTargets = [parentBox.y, parentBox.y + parentBox.h / 2, parentBox.y + parentBox.h];
    for (const s of siblings) {
        xTargets.push(s.x, s.x + s.w / 2, s.x + s.w);
        yTargets.push(s.y, s.y + s.h / 2, s.y + s.h);
    }

    let bestDx = threshold + 1;
    let guideX: number | null = null;
    for (const tx of xTargets) {
        for (const edge of [x, x + w / 2, x + w]) {
            const d = tx - edge;
            if (Math.abs(d) < Math.abs(bestDx)) {
                bestDx = d;
                guideX = tx;
            }
        }
    }
    if (guideX !== null && Math.abs(bestDx) <= threshold) {
        x += bestDx;
        guides.push({ axis: 'x', pos: guideX });
    }

    let bestDy = threshold + 1;
    let guideY: number | null = null;
    for (const ty of yTargets) {
        for (const edge of [y, y + h / 2, y + h]) {
            const d = ty - edge;
            if (Math.abs(d) < Math.abs(bestDy)) {
                bestDy = d;
                guideY = ty;
            }
        }
    }
    if (guideY !== null && Math.abs(bestDy) <= threshold) {
        y += bestDy;
        guides.push({ axis: 'y', pos: guideY });
    }

    return { box: { x, y, w, h }, guides };
}
