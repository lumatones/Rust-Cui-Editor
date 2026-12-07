import type { CuiNode, CuiPrefab, CuiPrefabVariant } from '../types/cui-ir';
import { applyPropertyPath } from '../panels/inspector';

function cloneWithFreshIds(node: CuiNode, uidFn: () => string, suffix: string): CuiNode {
    const cloned: CuiNode = JSON.parse(JSON.stringify(node));
    cloned.id = uidFn();
    cloned.name = `${node.name}_${suffix}`;
    cloned.children = (cloned.children || []).map((c, idx) => cloneWithFreshIds(c, uidFn, `${suffix}_${idx + 1}`));
    return cloned;
}

export function createPrefabFromNode(
    node: CuiNode,
    name: string,
    uidFn: () => string,
    variants: CuiPrefabVariant[] = []
): CuiPrefab {
    const id = `prefab_${uidFn()}`;
    const template: CuiNode = JSON.parse(JSON.stringify(node));
    node.prefabId = id;
    if (variants.length > 0 && !node.prefabVariant) {
        node.prefabVariant = variants[0].name;
    }
    return { id, name: name || node.name, template, variants };
}

export function instantiatePrefab(
    prefab: CuiPrefab,
    variantName: string | undefined,
    uidFn: () => string,
    instanceIndex = 1
): CuiNode {
    const instance = cloneWithFreshIds(prefab.template, uidFn, String(instanceIndex));
    instance.prefabId = prefab.id;
    if (variantName) {
        const variant = prefab.variants.find(v => v.name === variantName);
        if (variant) {
            instance.prefabVariant = variant.name;
            for (const [path, val] of Object.entries(variant.overrides)) {
                applyPropertyPath(instance, path, val);
            }
        }
    }
    return instance;
}

export function syncPrefabInstances(roots: CuiNode[], prefab: CuiPrefab): number {
    let updated = 0;
    const walk = (list: CuiNode[]) => {
        for (const node of list) {
            if (node.prefabId === prefab.id) {
                const variant = node.prefabVariant
                    ? prefab.variants.find(v => v.name === node.prefabVariant)
                    : undefined;
                if (prefab.template.image && node.image) {
                    node.image.color = prefab.template.image.color;
                }
                if (prefab.template.text && node.text) {
                    node.text.fontSize = prefab.template.text.fontSize;
                    node.text.font = prefab.template.text.font;
                }
                if (variant) {
                    for (const [path, val] of Object.entries(variant.overrides)) {
                        applyPropertyPath(node, path, val);
                    }
                }
                updated++;
            }
            if (node.children?.length) walk(node.children);
        }
    };
    walk(roots);
    return updated;
}
