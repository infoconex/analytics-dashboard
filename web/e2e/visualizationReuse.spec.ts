import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { Dashboard, DashboardDraft, DashboardWidget, SavedVisualization, SavedVisualizationDraft } from '../src/model';

const first = '72222222-2222-4222-8222-222222222221';
const second = '72222222-2222-4222-8222-222222222222';
const source: DashboardWidget = {
  id: '806e3063-18e9-4ddb-887a-229198c6dd04',
  title: 'Traffic sources',
  kind: 'donut', datasetKey: 'channels', metricKey: 'orders', dimensionKey: 'channel',
  columns: 9, height: 420,
  appearance: { showLegend: false, showSliceLabels: true, maxSliceLabels: 8, categorySort: 'valueAsc' },
};
const initial: Dashboard[] = [first, second].map((id, index) => ({
  id, organizationId: 'northstar', name: index ? 'Service performance' : 'Fictional analytics',
  description: 'Fictional sample data only.', widgets: index ? [] : [structuredClone(source)],
  revision: 1, createdBy: 'demo-owner', createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}));

async function fixture(page: Page, role: 'owner' | 'viewer' = 'owner', seed?: DashboardWidget[]) {
  let dashboards = structuredClone(initial);
  if (seed) dashboards[0]!.widgets = structuredClone(seed);
  let library: SavedVisualization[] = [];
  const calls: string[] = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    calls.push(`${method} ${path}`);
    if (path === '/api/identity') return route.fulfill({ json: { userId: 'demo-owner', displayName: 'Demo Analyst' } });
    if (path === '/api/organizations') return route.fulfill({ json: [{ id: 'northstar', name: 'Northstar Commerce', role }] });
    if (path === '/api/organizations/northstar/dashboards' && method === 'GET')
      return route.fulfill({ json: dashboards });
    if (path.startsWith('/api/organizations/northstar/dashboards/')) {
      const id = path.split('/').pop()!;
      const index = dashboards.findIndex(item => item.id === id);
      if (index < 0) return route.fulfill({ status: 404 });
      if (method === 'PUT' && role === 'owner') {
        const request = route.request().postDataJSON() as DashboardDraft & { expectedRevision: number };
        if (request.expectedRevision !== dashboards[index]!.revision) return route.fulfill({ status: 409 });
        dashboards[index] = { ...dashboards[index]!, ...request, revision: request.expectedRevision + 1 };
      }
      return route.fulfill({ json: dashboards[index] });
    }
    const prefix = '/api/organizations/northstar/visualizations';
    if (path === prefix && method === 'GET') return route.fulfill({ json: library });
    if (path === prefix && method === 'POST' && role === 'owner') {
      const payload = route.request().postDataJSON() as SavedVisualizationDraft;
      const now = '2026-01-01T00:00:00Z';
      const saved: SavedVisualization = { id: randomUUID(), organizationId: 'northstar',
        description: payload.description, definition: { ...payload.definition, id: randomUUID(), columns: null, height: null },
        revision: 1, createdBy: 'demo-owner', createdAt: now, updatedAt: now };
      library = [saved, ...library];
      return route.fulfill({ status: 201, json: saved });
    }
    if (path.startsWith(prefix + '/')) {
      const id = path.split('/').pop()!;
      const index = library.findIndex(item => item.id === id);
      if (index < 0) return route.fulfill({ status: 404 });
      if (method === 'PUT' && role === 'owner') {
        const payload = route.request().postDataJSON() as SavedVisualizationDraft & { expectedRevision: number };
        if (payload.expectedRevision !== library[index]!.revision) return route.fulfill({ status: 409 });
        library[index] = { ...library[index]!, description: payload.description,
          definition: { ...payload.definition, id: library[index]!.definition.id, columns: null, height: null },
          revision: payload.expectedRevision + 1 };
        return route.fulfill({ json: library[index] });
      }
      if (method === 'DELETE' && role === 'owner') {
        const expected = Number(new URL(route.request().url()).searchParams.get('expectedRevision'));
        if (expected !== library[index]!.revision) return route.fulfill({ status: 409 });
        library = library.filter(item => item.id !== id);
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ json: library[index] });
    }
    return route.fulfill({ status: 403 });
  });
  return { dashboards: () => dashboards, library: () => library, calls };
}

async function visit(page: Page, id = first) {
  await page.goto(`/#/organization/northstar/dashboard/${id}`);
  await expect(page.getByRole('button', { name: 'Edit dashboard' })).toBeVisible();
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  await page.mouse.move(8, 8);
  const path = info.outputPath(`ux23-${name}.png`);
  // Viewport capture, not fullPage: Chromium composites native <dialog> overlays
  // incorrectly into long full-page captures when the background scrolls.
  await page.screenshot({ path, animations: 'disabled', fullPage: false });
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible()) {
    const bounds = await dialog.boundingBox();
    const viewport = page.viewportSize()!;
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(-1);
    expect(bounds!.y).toBeGreaterThanOrEqual(-1);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
  }
  await info.attach(name, { path, contentType: 'image/png' });
  const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(width).toBeLessThanOrEqual(1);
  await writeFile(info.outputPath(`ux23-${name}.json`), JSON.stringify({
    viewport: page.viewportSize(), horizontalOverflow: width, sampleOnly: true,
  }, null, 2));
}

test('UX-23 organization library copies, edits, duplicates and survives reload without cross-dashboard mutation', async ({ page }, info) => {
  test.setTimeout(120_000);
  const api = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();

  await page.getByRole('button', { name: 'Save Traffic sources to library' }).click();
  const saveDialog = page.getByRole('dialog', { name: 'Save to visualization library' });
  await expect(saveDialog).toContainText('independently');
  await saveDialog.getByRole('textbox', { name: 'Visualization name' }).fill('Shared channel orders');
  await saveDialog.getByRole('textbox', { name: 'Description' }).fill('Reusable fictional marketing data');
  await saveDialog.getByRole('button', { name: 'Save to library' }).click();
  await expect(saveDialog).toHaveCount(0);
  expect(api.library()).toHaveLength(1);
  expect(api.library()[0]?.definition.columns).toBeNull();
  expect(api.library()[0]?.definition.appearance?.maxSliceLabels).toBe(8);
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
  await expect(picker).toContainText('independent copy');
  await picker.getByRole('textbox', { name: 'Search saved visualizations' }).fill('channel orders');
  await picker.getByRole('combobox', { name: 'Visualization type' }).selectOption('donut');
  await expect(picker.getByText('Shared channel orders')).toBeVisible();
  await picker.getByRole('button', { name: 'Preview' }).click();
  await expect(picker.getByRole('region', { name: 'Saved visualization preview' })).toContainText('Shared channel orders');
  await screenshot(page, info, 'desktop-library-and-preview');
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(accessibility.violations.map(item => item.id)).toEqual([]);
  await picker.getByRole('button', { name: 'Add copy' }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  await page.getByRole('button', { name: 'Save changes' }).click();

  expect(api.dashboards()[0]?.widgets).toHaveLength(2);
  const inserted = api.dashboards()[0]!.widgets[1]!;
  expect(inserted.id).not.toBe(source.id);
  expect(inserted.title).toBe('Shared channel orders');
  expect(inserted.columns).toBeUndefined();
  expect(inserted.appearance).toEqual(source.appearance);
  await page.reload();
  await expect(page.getByRole('article', { name: 'Shared channel orders' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Duplicate Shared channel orders' }).click();
  await expect(page.getByRole('article', { name: 'Shared channel orders (copy)' })).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  const duplicate = api.dashboards()[0]!.widgets[2]!;
  expect(duplicate.id).not.toBe(inserted.id);
  expect(duplicate.appearance).toEqual(inserted.appearance);

  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  await picker.getByRole('button', { name: 'Edit template' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit saved visualization' });
  await expect(editor).toContainText('Existing dashboard copies remain unchanged');
  await editor.getByRole('textbox', { name: 'Title' }).fill('Updated reusable channel orders');
  await editor.getByRole('textbox', { name: 'Template description' }).fill('Updated for future dashboards');
  await editor.getByRole('button', { name: 'Save template' }).click();
  await expect(picker).toBeVisible();
  expect(api.library()[0]?.revision).toBe(2);
  expect(api.dashboards()[0]!.widgets[1]!.title).toBe('Shared channel orders');
  await picker.getByRole('button', { name: 'Add copy' }).click();
  await expect(page.getByRole('article', { name: 'Updated reusable channel orders' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove Updated reusable channel orders' }).click();
  await expect(page.getByRole('article', { name: 'Updated reusable channel orders' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(api.library()).toHaveLength(1);

  await visit(page, second);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  await picker.getByRole('button', { name: 'Add copy' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(api.dashboards()[1]?.widgets.map(item => item.title)).toEqual(['Updated reusable channel orders']);
  expect(api.dashboards()[0]?.widgets[1]?.title).toBe('Shared channel orders');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  await screenshot(page, info, 'mobile-library');
  await expect(picker.getByRole('button', { name: 'Close library' })).toBeHidden();
  const closeButton = picker.getByRole('button', { name: 'Close', exact: true });
  const closeBounds = await closeButton.boundingBox();
  expect(closeBounds).not.toBeNull();
  expect(closeBounds!.y + closeBounds!.height).toBeLessThanOrEqual(844);
  const mobileAccessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(mobileAccessibility.violations.map(item => item.id)).toEqual([]);
  await closeButton.click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
});

test('UX-23 empty saved library is helpful and viewer cannot perform mutations', async ({ page }, info) => {
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
  await expect(picker).toContainText('No saved visualizations yet');
  await screenshot(page, info, 'empty-library');
  await picker.getByRole('button', { name: 'Create visualization' }).click();
  await expect(page.getByRole('dialog', { name: 'Configure visualization' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Configure visualization' }).getByRole('button', { name: 'Cancel' }).click();
  expect(api.library()).toHaveLength(0);

  const viewer = await page.context().newPage();
  await fixture(viewer, 'viewer');
  await viewer.goto(`/#/organization/northstar/dashboard/${first}`);
  await expect(viewer.getByRole('button', { name: 'Edit dashboard' })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Add saved visualization' })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Save Traffic sources to library' })).toHaveCount(0);
  await viewer.close();
});

test('UX-24 library actions do not overlap at 320px, 390px, tablet or desktop; close and focus recover', async ({ page }, info) => {
  test.setTimeout(120_000);
  await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Save Traffic sources to library' }).click();
  await page.getByRole('dialog', { name: 'Save to visualization library' })
    .getByRole('button', { name: 'Save to library' }).click();
  for (const { width, height, label } of [
    { width: 320, height: 640, label: 'reflow-400-percent-equivalent' },
    { width: 390, height: 844, label: 'phone' },
    { width: 720, height: 850, label: 'reflow-200-percent-equivalent' },
    { width: 768, height: 1024, label: 'tablet' },
    { width: 1440, height: 900, label: 'desktop' },
  ]) {
    await page.setViewportSize({ width, height });
    const launcher = page.getByRole('button', { name: 'Add saved visualization' });
    await launcher.click();
    const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
    const closeFooter = picker.locator('.library-close-footer');
    if (width <= 720) await expect(closeFooter).toBeHidden();
    else await expect(closeFooter).toBeVisible();
    for (const name of ['Add copy', 'Preview', 'Edit template', 'Delete template']) {
      const control = picker.getByRole('button', { name });
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
      const bounds = await control.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
    const overflowDetails = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      offenders: Array.from(document.querySelectorAll<HTMLElement>('*'))
        .map(node => ({ node, bounds: node.getBoundingClientRect() }))
        .filter(({ node, bounds }) => bounds.right > innerWidth + 2 && bounds.width > 0
          && getComputedStyle(node).position !== 'fixed')
        .slice(0, 18).map(({ node, bounds }) => ({
          tag: node.tagName, className: String(node.className).slice(0, 100),
          right: Math.round(bounds.right), width: Math.round(bounds.width),
        })),
    }));
    expect(overflowDetails.overflow, JSON.stringify(overflowDetails)).toBeLessThanOrEqual(1);
    await screenshot(page, info, `ux24-library-${label}`);
    if (width <= 720) {
      const lastAction = picker.getByRole('button', { name: 'Delete template' });
      await lastAction.focus();
      await page.keyboard.press('Tab');
      await expect(picker.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(lastAction).toBeFocused();
    }
    if (width === 320 || width === 390) {
      const accessibility = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(accessibility.violations.map(item => item.id)).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(launcher).toBeFocused();
  }
});

test('UX-24 stale dashboard save preserves draft and explicitly reloads authorized current revision', async ({ page }, info) => {
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('textbox', { name: 'Dashboard name' }).fill('My unreconciled draft');
  api.dashboards()[0]!.name = 'Updated in another browser';
  api.dashboards()[0]!.revision = 2;
  await page.getByRole('button', { name: 'Save changes' }).click();
  const recovery = page.getByRole('region', { name: 'Dashboard conflict recovery' });
  await expect(recovery).toContainText('latest saved revision 2');
  await expect(recovery).toContainText('Updated in another browser');
  await expect(page.getByRole('textbox', { name: 'Dashboard name' })).toHaveValue('My unreconciled draft');
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await screenshot(page, info, 'ux24-dashboard-conflict');

  page.once('dialog', dialog => dialog.dismiss());
  await recovery.getByRole('button', { name: 'Reload latest (discard draft)' }).click();
  await expect(page.getByRole('textbox', { name: 'Dashboard name' })).toHaveValue('My unreconciled draft');
  page.once('dialog', dialog => dialog.accept());
  await recovery.getByRole('button', { name: 'Reload latest (discard draft)' }).click();
  await expect(page.getByRole('heading', { name: 'Updated in another browser' })).toBeVisible();
  expect(api.dashboards()[0]!.name).toBe('Updated in another browser');
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('textbox', { name: 'Dashboard name' }).fill('Safe second attempt');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(api.dashboards()[0]!.revision).toBe(3);
  expect(api.dashboards()[0]!.name).toBe('Safe second attempt');
});

test('UX-24 stale template edits and deletions recover without changing dashboard copies', async ({ page }, info) => {
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Save Traffic sources to library' }).click();
  await page.getByRole('dialog', { name: 'Save to visualization library' })
    .getByRole('button', { name: 'Save to library' }).click();
  const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  await picker.getByRole('button', { name: 'Edit template' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit saved visualization' });
  await editor.getByRole('textbox', { name: 'Title' }).fill('My template draft');
  api.library()[0]!.revision = 2;
  api.library()[0]!.definition.title = 'Updated by second editor';
  await editor.getByRole('button', { name: 'Save template' }).click();
  const recovery = editor.getByRole('region', { name: 'Template conflict recovery' });
  await expect(recovery).toContainText('latest revision 2');
  await expect(editor.getByRole('textbox', { name: 'Title' })).toHaveValue('My template draft');
  await expect(editor.getByRole('button', { name: 'Save template' })).toBeDisabled();
  // Conflict recovery must be visible without the user hunting above their
  // current scroll position in the long visual editor.
  await expect(recovery).toBeInViewport();
  await expect(recovery).toBeFocused();
  await screenshot(page, info, 'ux24-template-conflict');
  page.once('dialog', dialog => dialog.accept());
  await recovery.getByRole('button', { name: 'Reopen latest template (discard edits)' }).click();
  await expect(editor.getByRole('textbox', { name: 'Title' })).toHaveValue('Updated by second editor');
  await editor.getByRole('textbox', { name: 'Title' }).fill('Curated template');
  await editor.getByRole('button', { name: 'Save template' }).click();
  await expect(picker).toBeVisible();
  expect(api.library()[0]!.revision).toBe(3);
  expect(api.dashboards()[0]!.widgets[0]!.title).toBe('Traffic sources');
  page.once('dialog', dialog => {
    api.library()[0]!.revision = 4;
    return dialog.accept();
  });
  await picker.getByRole('button', { name: 'Delete template' }).click();
  await expect(picker.getByRole('alert')).toContainText('library was refreshed');
  expect(api.library()).toHaveLength(1);
  page.once('dialog', dialog => dialog.accept());
  await picker.getByRole('button', { name: 'Delete template' }).click();
  await expect(picker).toContainText('No saved visualizations yet');
  expect(api.library()).toHaveLength(0);
  expect(api.dashboards()[0]!.widgets[0]!.title).toBe('Traffic sources');
});

test('UX-25 bounded widget Undo/Redo reverses duplication, removal, reorder, resize and configuration before Save', async ({ page }, info) => {
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  const undo = page.getByRole('button', { name: 'Undo widget change' });
  const redo = page.getByRole('button', { name: 'Redo widget change' });
  const save = page.getByRole('button', { name: 'Save changes' });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  await page.getByRole('button', { name: 'Duplicate Traffic sources' }).click();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();
  await expect(undo).toBeEnabled();
  await screenshot(page, info, 'ux25-desktop-undo-ready');
  await undo.click();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toHaveCount(0);
  await expect(save).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();

  await page.getByRole('button', { name: 'Remove Traffic sources (copy)' }).click();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toHaveCount(0);
  await undo.click();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();

  const ids = () => page.locator('.canvas-item[data-widget-id]').evaluateAll(
    nodes => nodes.map(node => node.getAttribute('data-widget-id')),
  );
  const initialOrder = await ids();
  await page.getByRole('button', { name: 'Move Traffic sources (copy) earlier' }).click();
  await expect.poll(ids).toEqual([initialOrder[1], initialOrder[0]]);
  await undo.click();
  await expect.poll(ids).toEqual(initialOrder);

  const resize = page.getByRole('button', { name: /Resize Traffic sources \(copy\):/ });
  await resize.focus();
  await page.keyboard.press('ArrowRight');
  const copy = page.locator('.canvas-item[data-widget-id]').nth(1);
  await expect(copy).toHaveAttribute('style', /--widget-columns: 12/);
  await undo.click();
  await expect(copy).toHaveAttribute('style', /--widget-columns: 9/);

  await page.getByRole('button', { name: 'Edit Traffic sources (copy)' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit dashboard visualization' });
  await editor.getByRole('textbox', { name: 'Title' }).fill('My edited widget');
  await editor.getByRole('button', { name: 'Update visualization' }).click();
  await expect(page.getByRole('article', { name: 'My edited widget' })).toBeVisible();
  await undo.click();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();
  await redo.click();
  await expect(page.getByRole('article', { name: 'My edited widget' })).toBeVisible();
  await screenshot(page, info, 'ux25-desktop-redo');

  expect(api.dashboards()[0]!.revision).toBe(1);
  await save.click();
  expect(api.dashboards()[0]!.revision).toBe(2);
  expect(api.dashboards()[0]!.widgets[1]!.title).toBe('My edited widget');
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
});

test('UX-25 library saves remain independent of widget history; Cancel returns to library and clears draft', async ({ page }) => {
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  const undo = page.getByRole('button', { name: 'Undo widget change' });
  const redo = page.getByRole('button', { name: 'Redo widget change' });
  await page.getByRole('button', { name: 'Save Traffic sources to library' }).click();
  await page.getByRole('dialog', { name: 'Save to visualization library' }).getByRole('button', { name: 'Save to library' }).click();
  expect(api.library()).toHaveLength(1);
  await expect(undo).toBeDisabled();

  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
  await picker.getByRole('button', { name: 'Edit template' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit saved visualization' });
  await editor.getByRole('textbox', { name: 'Title' }).fill('Uncommitted template title');
  page.once('dialog', dialog => dialog.accept());
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toBeVisible();
  expect(api.library()[0]!.definition.title).toBe('Traffic sources');

  await picker.getByRole('button', { name: 'Create new instead' }).click();
  await expect(page.getByRole('dialog', { name: 'Configure visualization' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Configure visualization' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toBeVisible();

  await picker.getByRole('button', { name: 'Add copy' }).click();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(page.getByRole('article', { name: 'Traffic sources' })).toHaveCount(1);
  await redo.click();
  await expect(page.getByRole('article', { name: 'Traffic sources' })).toHaveCount(2);
  expect(api.dashboards()[0]!.widgets).toHaveLength(1);
  expect(api.library()).toHaveLength(1);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  expect(api.library()).toHaveLength(1);
  expect(api.dashboards()[0]!.widgets).toHaveLength(1);
});

test('UX-25 undo of conflicted local draft does not bypass server revision checks', async ({ page }, info) => {
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Duplicate Traffic sources' }).click();
  api.dashboards()[0]!.revision = 2;
  api.dashboards()[0]!.name = 'Updated in another session';
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('region', { name: 'Dashboard conflict recovery' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo widget change' }).click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  expect(api.dashboards()[0]!.revision).toBe(2);
  await screenshot(page, info, 'ux25-conflict-after-undo');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Reload latest (discard draft)' }).click();
  await expect(page.getByRole('heading', { name: 'Updated in another session' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await expect(page.getByRole('button', { name: 'Undo widget change' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Redo widget change' })).toBeDisabled();
});

test('UX-25 mobile Undo controls and in-flow visualization editor actions fit 320 to desktop', async ({ page }, info) => {
  test.setTimeout(120_000);
  await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Duplicate Traffic sources' }).click();
  for (const { width, height } of [
    { width: 320, height: 640 }, { width: 390, height: 844 },
    { width: 720, height: 850 }, { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width, height });
    for (const name of ['Undo widget change', 'Redo widget change', 'Save changes', 'Cancel']) {
      const control = page.getByRole('button', { name, exact: name === 'Cancel' });
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
      const rect = await control.boundingBox();
      expect(rect!.x).toBeGreaterThanOrEqual(-1);
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(width + 1);
    }
    await screenshot(page, info, `ux25-toolbar-${width}`);
    await page.getByRole('button', { name: 'Edit Traffic sources', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit dashboard visualization' });
    const actions = dialog.locator('.modal-actions');
    if (width <= 480) await expect(actions).toHaveCSS('position', 'static');
    for (const name of ['Cancel', 'Update visualization']) {
      const action = dialog.getByRole('button', { name });
      await action.scrollIntoViewIfNeeded();
      await expect(action).toBeInViewport();
    }
    await screenshot(page, info, `ux25-editor-${width}`);
    if (width === 320 || width === 390) {
      const report = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(report.violations.map(v => v.id)).toEqual([]);
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
});

test('UX-25 keyboard shortcuts respect input focus and divergent history branches', async ({ page }) => {
  await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Duplicate Traffic sources' }).click();
  const undo = page.getByRole('button', { name: 'Undo widget change' });
  const redo = page.getByRole('button', { name: 'Redo widget change' });
  await undo.focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toHaveCount(0);
  await redo.focus();
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();

  const name = page.getByRole('textbox', { name: 'Dashboard name' });
  await name.focus();
  await page.keyboard.press('Control+z');
  // Dashboard history is not consumed by input-field native undo.
  await expect(undo).toBeEnabled();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();

  await undo.click();
  await expect(redo).toBeEnabled();
  await page.getByRole('button', { name: 'Duplicate Traffic sources' }).click();
  await expect(redo).toBeDisabled();
  await expect(page.getByRole('article', { name: 'Traffic sources (copy)' })).toBeVisible();
});


test('UX-26 circular charts fit their own widget without clipping at mobile, tablet and desktop widths', async ({ page }, info) => {
  test.setTimeout(180_000);
  await fixture(page);
  for (const width of [320, 390, 720, 768, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await visit(page);
    const widget = page.locator(`[data-widget-id="${source.id}"]`);
    const chart = widget.locator('.widget-chart');
    await expect(chart.locator('.recharts-pie-sector')).toHaveCount(5);
    if (width <= 390) {
      await expect(chart.locator('.chart-outside-label')).toHaveCount(0);
      await expect(widget.getByText(/Outside labels do not fit this chart size/)).toBeVisible();
    }
    // The chart may initially paint labels using its previous width while
    // ResizeObserver reacts to a viewport change. Wait for the actual chart
    // frame to settle; never relax or suppress the final bounding-box checks.
    await expect.poll(async () => chart.evaluate(element => {
      const frame = element.getBoundingClientRect();
      const labels = [...element.querySelectorAll('.chart-outside-label')];
      if (frame.width < 480 && labels.length > 0) return false;
      return labels.every(label => {
        const bounds = label.getBoundingClientRect();
        return bounds.left >= frame.left - 2 && bounds.right <= frame.right + 2
          && bounds.top >= frame.top - 2 && bounds.bottom <= frame.bottom + 2;
      });
    }), { timeout: 10000, message: 'Circular labels must fit the settled chart frame after resize' }).toBe(true);
    // Read DOM geometry atomically. ResizeObserver can legitimately rebuild
    // an SVG label between Playwright .all() and boundingBox() awaits.
    const labelGeometry = await chart.evaluate(element => {
      const frame = element.getBoundingClientRect();
      return [...element.querySelectorAll('.chart-outside-label')].map(label => {
        const box = label.getBoundingClientRect();
        return {
          left: box.left - frame.left, right: box.right - frame.left,
          top: box.top - frame.top, bottom: box.bottom - frame.top,
          width: frame.width, height: frame.height,
        };
      });
    });
    for (const box of labelGeometry) {
      expect(box.left).toBeGreaterThanOrEqual(-2);
      expect(box.right).toBeLessThanOrEqual(box.width + 2);
      expect(box.top).toBeGreaterThanOrEqual(-2);
      expect(box.bottom).toBeLessThanOrEqual(box.height + 2);
    }
    await expect(widget.locator('.chart-data summary')).toContainText('View data table');
    await widget.scrollIntoViewIfNeeded();
    await screenshot(page, info, `ux26-circular-${width}`);
  }
});

test('UX-26 mobile edit size controls, Undo/Redo, persisted layout and pie preview remain usable', async ({ page }, info) => {
  test.setTimeout(180_000);
  const api = await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  const item = page.locator(`[data-widget-id="${source.id}"]`);
  const size = item.locator('.canvas-size-tools');
  await expect(size.locator('summary')).toBeVisible();
  await size.locator('summary').click();
  const taller = size.getByRole('button', { name: 'Taller Traffic sources' });
  await expect(taller).toBeVisible();
  const bounds = await taller.boundingBox();
  expect(bounds!.height).toBeGreaterThanOrEqual(44);
  await taller.click();
  await expect(item).toHaveAttribute('style', /--widget-height: 460px/);
  await page.getByRole('button', { name: 'Undo widget change' }).click();
  await expect(item).toHaveAttribute('style', /--widget-height: 420px/);
  await page.getByRole('button', { name: 'Redo widget change' }).click();
  await expect(item).toHaveAttribute('style', /--widget-height: 460px/);
  await size.getByRole('button', { name: 'Narrower Traffic sources on desktop' }).click();
  await expect(item).toHaveAttribute('style', /--widget-columns: 6/);
  await item.scrollIntoViewIfNeeded();
  await screenshot(page, info, 'ux26-mobile-touch-sizing');

  await item.getByRole('button', { name: 'Edit Traffic sources' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit dashboard visualization' });
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: /Pie chart/ }).click();
  await expect(editor.getByRole('region', { name: 'Live visualization preview' }).locator('.recharts-pie-sector')).toHaveCount(5);
  await screenshot(page, info, 'ux26-mobile-pie-editor');
  await editor.getByRole('button', { name: 'Update visualization' }).click();
  await expect(item.getByRole('article', { name: 'Traffic sources' })).toHaveClass(/widget-pie/);
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(api.dashboards()[0]!.widgets[0]).toMatchObject({ columns: 6, height: 460, kind: 'pie' });
  await page.reload();
  await expect(item).toHaveAttribute('style', /--widget-height: 460px/);
  await expect(item.getByRole('article', { name: 'Traffic sources' })).toHaveClass(/widget-pie/);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await expect(size.locator('summary')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add saved visualization' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  // Report the exact node and measured contrast on failure so the visual
  // defect can be fixed, not ignored or excluded from the WCAG audit.
  expect(a11y.violations.map(item => ({
    id: item.id,
    nodes: item.nodes.map(node => ({
      html: node.html, failureSummary: node.failureSummary,
    })),
  }))).toEqual([]);
});

test('UX-26 nine visualization kinds retain sensible mixed-dashboard bounds at all target viewports', async ({ page }, info) => {
  test.setTimeout(180_000);
  const kinds: DashboardWidget['kind'][] = ['metric', 'line', 'area', 'bar', 'donut', 'pie', 'histogram', 'scatter', 'table'];
  const widgets: DashboardWidget[] = kinds.map(kind => {
    const commerce = ['metric', 'line', 'area', 'histogram'].includes(kind);
    return {
      ...source, id: randomUUID(), title: `UX26 ${kind}`, kind,
      datasetKey: commerce ? 'commerce' : 'channels',
      metricKey: kind === 'scatter' ? 'orders' : commerce ? 'revenue' : 'sessions',
      dimensionKey: kind === 'scatter' ? 'sessions' : commerce ? 'month' : 'channel',
      columns: kind === 'metric' ? 3 : kind === 'table' ? 12 : 6,
      height: kind === 'metric' ? 220 : 420,
      appearance: kind === 'donut' || kind === 'pie'
        ? { showLegend: true, showSliceLabels: true, maxSliceLabels: 8 } : undefined,
    };
  });
  await fixture(page, 'owner', widgets);
  for (const width of [320, 390, 720, 768, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await visit(page);
    for (const widget of widgets) {
      const tile = page.getByRole('article', { name: widget.title, exact: true });
      await expect(tile).toBeVisible();
      const rect = await tile.boundingBox();
      expect(rect).not.toBeNull();
      expect(rect!.width).toBeGreaterThan(190);
      expect(rect!.x).toBeGreaterThanOrEqual(-1);
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(width + 1);
    }
    const firstTile = page.locator(`[data-widget-id="${widgets[0]!.id}"]`);
    await firstTile.scrollIntoViewIfNeeded();
    await screenshot(page, info, `ux26-mixed-start-${width}`);
    const circular = page.locator(`[data-widget-id="${widgets[5]!.id}"]`);
    await circular.scrollIntoViewIfNeeded();
    await screenshot(page, info, `ux26-mixed-circular-${width}`);
    const lastTile = page.locator(`[data-widget-id="${widgets[8]!.id}"]`);
    await lastTile.scrollIntoViewIfNeeded();
    await screenshot(page, info, `ux26-mixed-table-${width}`);
  }
});


test('UX-27 guarded editor Cancel, Escape and Close preserve modified dashboard and library drafts', async ({ page }, info) => {
  test.setTimeout(120_000);
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Edit Traffic sources' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit dashboard visualization' });
  await expect(editor.getByRole('navigation', { name: 'Authoring location' })).toContainText('Edit dashboard copy');
  await expect(editor).toContainText('Dashboard Save changes is still required');
  await editor.getByRole('textbox', { name: 'Title' }).fill('Locally changed dashboard widget');

  page.once('dialog', dialog => dialog.dismiss());
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor.getByRole('textbox', { name: 'Title' })).toHaveValue('Locally changed dashboard widget');
  await screenshot(page, info, 'ux27-edit-discard-declined');

  page.once('dialog', dialog => dialog.dismiss());
  await page.keyboard.press('Escape');
  await expect(editor).toBeVisible();

  page.once('dialog', dialog => dialog.accept());
  await editor.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Traffic sources' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

  // No dialog is necessary when the editor is pristine.
  await page.getByRole('button', { name: 'Edit Traffic sources' }).click();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);

  await page.getByRole('button', { name: 'Save Traffic sources to library' }).click();
  await page.getByRole('dialog', { name: 'Save to visualization library' }).getByRole('button', { name: 'Save to library' }).click();
  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
  await picker.getByRole('button', { name: 'Edit template' }).click();
  const template = page.getByRole('dialog', { name: 'Edit saved visualization' });
  await expect(template.getByRole('navigation', { name: 'Authoring location' })).toContainText('Reusable template');
  await expect(template).toContainText('existing dashboard copies are not modified');
  await template.getByRole('textbox', { name: 'Template description' }).fill('Uncommitted library description');
  page.once('dialog', dialog => dialog.dismiss());
  await template.getByRole('button', { name: 'Cancel' }).click();
  await expect(template.getByRole('textbox', { name: 'Template description' })).toHaveValue('Uncommitted library description');
  expect(api.library()[0]?.description).toBe('');
  await screenshot(page, info, 'ux27-template-discard-declined');

  page.once('dialog', dialog => dialog.accept());
  await template.getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toBeVisible();
  expect(api.library()[0]?.description).toBe('');
  await picker.getByRole('button', { name: 'Add copy' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added an independent copy' })).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(api.dashboards()[0]?.widgets).toHaveLength(2);
  expect(api.dashboards()[0]?.widgets[1]?.id).not.toBe(source.id);
  expect(api.library()).toHaveLength(1);
});

test('UX-27 partially completed dashboard creation asks before discarding, with no phantom dashboard', async ({ page }) => {
  await fixture(page);
  await page.goto('/#/organization/northstar/dashboards');
  await page.getByRole('button', { name: 'New dashboard', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create dashboard' });
  await dialog.getByRole('textbox', { name: 'Dashboard name' }).fill('Unfinished dashboard');
  page.once('dialog', confirmation => confirmation.dismiss());
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Dashboard name' })).toHaveValue('Unfinished dashboard');
  page.once('dialog', confirmation => confirmation.accept());
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unfinished dashboard' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New dashboard', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Dashboard name' })).toHaveValue('');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('UX-27 complete mobile-to-desktop authoring context, preview, discard and saved round trip', async ({ page }, info) => {
  test.setTimeout(180_000);
  const api = await fixture(page);
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  for (const { width, height } of [
    { width: 320, height: 640 }, { width: 390, height: 844 },
    { width: 720, height: 850 }, { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: /Add visualization/ }).click();
    const editor = page.getByRole('dialog', { name: 'Configure visualization' });
    await expect(editor.getByRole('navigation', { name: 'Authoring location' })).toContainText('New dashboard visualization');
    await expect(editor).toContainText('Dashboard Save changes is still required');
    await editor.getByRole('button', { name: /Pie chart/ }).click();
    await expect(editor.getByRole('region', { name: 'Live visualization preview' })).toBeVisible();
    await editor.getByRole('button', { name: 'Add to dashboard' }).scrollIntoViewIfNeeded();
    await screenshot(page, info, `ux27-editor-${width}`);
    if (width <= 390) {
      const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(a11y.violations.map(item => item.id)).toEqual([]);
    }
    page.once('dialog', dialog => dialog.accept());
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await screenshot(page, info, `ux27-composition-${width}`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Add visualization/ }).click();
  const builder = page.getByRole('dialog', { name: 'Configure visualization' });
  await builder.getByRole('button', { name: /Pie chart/ }).click();
  await builder.getByRole('textbox', { name: 'Title' }).fill('UX27 saved channel breakdown');
  await builder.getByRole('button', { name: 'Add to dashboard' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Visualization added to dashboard draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  await screenshot(page, info, 'ux27-mobile-unsaved-draft');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(api.dashboards()[0]?.revision).toBe(2);
  await page.reload();
  await expect(page.getByRole('article', { name: 'UX27 saved channel breakdown' })).toBeVisible();
  await screenshot(page, info, 'ux27-mobile-saved-dashboard');
});

test('EXP-06 persists bounded raw query authoring and independent reusable copies under shared selections', async ({ page }, info) => {
  test.setTimeout(120_000);
  const api = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit(page);
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: /Add visualization/ }).click();
  const editor = page.getByRole('dialog', { name: 'Configure visualization' });
  await editor.getByRole('button', { name: 'Use fictional raw records' }).press('Enter');
  await expect(editor.getByLabel('Raw dataset')).toBeFocused();
  await editor.getByRole('textbox', { name: 'Title' }).fill('Raw sales totals');
  await editor.getByLabel('Group by').selectOption('customer_id');
  await expect(editor.getByRole('region', { name: 'Live visualization preview' })).toContainText('2,400');
  await editor.getByRole('button', { name: 'Add to dashboard' }).click();
  await page.getByRole('button', { name: 'Save Raw sales totals to library' }).click();
  const saveDialog = page.getByRole('dialog', { name: 'Save to visualization library' });
  await saveDialog.getByRole('textbox', { name: 'Visualization name' }).fill('Raw sales reusable');
  await saveDialog.getByRole('button', { name: 'Save to library' }).click();
  await expect(saveDialog).toHaveCount(0);
  expect(api.library()[0]?.definition.queryDefinition).toMatchObject({ dataset: 'sales', aggregate: 'sum', groupByDimension: 'customer_id' });

  await page.getByRole('button', { name: 'Add saved visualization' }).click();
  const picker = page.getByRole('dialog', { name: 'Add saved visualization' });
  await picker.getByRole('button', { name: 'Edit template' }).click();
  const template = page.getByRole('dialog', { name: 'Edit saved visualization' });
  await template.getByRole('textbox', { name: 'Title' }).fill('Raw sales count');
  await template.getByLabel('Group by').selectOption('order_status');
  await template.getByLabel('Aggregate').selectOption('count');
  await template.getByRole('button', { name: 'Save template' }).click();
  await picker.getByRole('button', { name: 'Add copy' }).click();
  await expect(picker).toHaveCount(0);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: 'Edit dashboard' })).toBeVisible();
  expect(api.dashboards()[0]?.widgets.map(widget => widget.queryDefinition?.aggregate)).toEqual([undefined, 'sum', 'count']);
  expect(api.library()[0]?.revision).toBe(2);
  await page.reload();
  const sumCard = page.getByRole('article', { name: 'Raw sales totals', exact: true });
  const countCard = page.getByRole('article', { name: 'Raw sales count', exact: true });
  await expect(sumCard).toContainText('4 fictional records');
  await expect(sumCard).toContainText('Fictional raw records · Sales · SQL Server');
  await expect(countCard).toContainText('Count records by Order status');
  const filterDisclosure = page.locator('.dashboard-consumer-filter');
  await filterDisclosure.locator('summary').press('Enter');
  const calendar = page.locator('.reporting-calendar');
  await calendar.getByRole('combobox', { name: 'Reporting period', exact: true }).selectOption('custom');
  await calendar.getByLabel('Start date and time', { exact: true }).fill('2026-11-18T00:00');
  await calendar.getByLabel('End date and time (exclusive)').fill('2026-11-21T00:00');
  await calendar.getByRole('button', { name: 'Apply reporting period' }).press('Enter');
  const panel = page.locator('.field-filter-builder');
  await panel.getByRole('combobox', { name: 'Business dimension' }).selectOption('customer_id');
  await panel.getByRole('combobox', { name: 'Filter comparison' }).selectOption('Equal');
  await panel.getByRole('textbox', { name: 'Filter value' }).fill('C-103');
  await panel.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(sumCard.getByRole('row', { name: /C-103/ })).toContainText('2,400');
  await expect(countCard.getByRole('row', { name: /Open/ })).toContainText('1');
  await expect(sumCard).toContainText('Applied 1 typed filter before aggregation.');
  await expect(countCard).toContainText('Reporting period applied before aggregation.');
  expect(api.dashboards()[0]?.revision).toBe(2);
  expect(api.calls.filter(call => /data-sources|queries|connection/.test(call))).toEqual([]);

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await sumCard.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const geometry = await sumCard.evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 1);
    const path = info.outputPath(`exp06-saved-query-${width}.png`);
    await page.screenshot({ path, animations: 'disabled' });
    await info.attach(`exp06-saved-query-${width}`, { path, contentType: 'image/png' });
  }
  await page.emulateMedia({ forcedColors: 'active' });
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(accessibility.violations.map(item => item.id)).toEqual([]);
  const forced = info.outputPath('exp06-saved-query-forced-colors.png');
  await page.screenshot({ path: forced, animations: 'disabled' });
  await info.attach('exp06-saved-query-forced-colors', { path: forced, contentType: 'image/png' });
  await panel.getByRole('button', { name: 'Remove Customer is C-103' }).press('Enter');
  await expect(panel.getByLabel('Business dimension')).toBeFocused();
  await calendar.getByRole('button', { name: 'Clear reporting period' }).press('Enter');
  await expect(sumCard).toContainText('4 fictional records');
  // Leaving the saved viewer unmounts the controls; neither selection may
  // survive invisibly or alter the saved revision.
  await page.emulateMedia({ forcedColors: 'none' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await calendar.getByRole('combobox', { name: 'Reporting period', exact: true }).selectOption('custom');
  await calendar.getByLabel('Start date and time', { exact: true }).fill('2026-11-18T00:00');
  await calendar.getByLabel('End date and time (exclusive)').fill('2026-11-21T00:00');
  await calendar.getByRole('button', { name: 'Apply reporting period' }).press('Enter');
  await panel.getByRole('textbox', { name: 'Filter value' }).fill('C-103');
  await panel.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(sumCard).toContainText('1 fictional record');
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await expect(calendar).toHaveCount(0);
  await expect(sumCard).toContainText('4 fictional records');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(calendar.locator('h3')).toContainText('All time');
  await expect(sumCard).toContainText('4 fictional records');
  await filterDisclosure.locator('summary').press('Enter');
  await expect(panel.getByRole('region', { name: 'Active business filters' })).toContainText('No field filters');
  expect(api.dashboards()[0]?.revision).toBe(2);
  await page.reload();
  await expect(countCard).toContainText('4 fictional records');
  expect(api.dashboards()[0]?.widgets[1]?.queryDefinition?.aggregate).toBe('sum');
});
