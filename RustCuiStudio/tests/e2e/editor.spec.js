'use strict';
const { test, expect } = require('@playwright/test');

test('editor boots and renders the canvas with the shop template', async ({ page }) => {
    await page.goto('/index.html');

    // The canvas stage should render at least one CUI node.
    await expect(page.locator('.cui-node').first()).toBeVisible({ timeout: 15000 });

    // The layers tree should list layers.
    await expect(page.locator('#layersTree .layer-item').first()).toBeVisible();
});

test('clicking a palette card adds an element', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page.locator('.cui-node').first()).toBeVisible({ timeout: 15000 });

    // Switch to the "Элементы" palette tab, then add a panel.
    await page.locator('[data-left-tab="elements"]').click();
    await expect(page.locator('[data-add-kind="panel"]').first()).toBeVisible();

    const before = await page.locator('.cui-node').count();
    await page.locator('[data-add-kind="panel"]').first().click();
    await page.waitForTimeout(200);

    const after = await page.locator('.cui-node').count();
    expect(after).toBeGreaterThan(before);
});

test('command palette opens with Ctrl+K and lists actions', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page.locator('.cui-node').first()).toBeVisible({ timeout: 15000 });

    await page.keyboard.press('Control+k');
    await expect(page.locator('#commandPalette')).toBeVisible();
    await expect(page.locator('.cp-item').first()).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('#commandPalette')).toBeHidden();
});
