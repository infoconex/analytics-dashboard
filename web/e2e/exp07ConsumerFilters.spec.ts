import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Dashboard } from '../src/model';

const dashboardId = 'a8bb1bc7-a1d5-4ea5-9268-6b1b7c0a3441';
const dashboard: Dashboard = {
  id: dashboardId, organizationId: 'northstar', name: 'Mixed filter scope', description: 'Fictional sample dashboard',
  revision: 7, createdBy: 'demo-owner', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  widgets: [
    { id: 'legacy', title: 'Legacy revenue', kind: 'metric', datasetKey: 'commerce', metricKey: 'revenue', dimensionKey: 'month' },
    { id: 'sales', title: 'Saved sales query', kind: 'bar', datasetKey: 'fictionalQuery', metricKey: 'query', dimensionKey: 'query',
      queryDefinition: { dataset: 'sales', visualization: 'bar', groupByDimension: 'order_status', aggregate: 'sum', measureDimension: 'amount' } },
    { id: 'inventory', title: 'Saved inventory query', kind: 'bar', datasetKey: 'fictionalQuery', metricKey: 'query', dimensionKey: 'query',
      queryDefinition: { dataset: 'inventory', visualization: 'bar', groupByDimension: 'category', aggregate: 'sum', measureDimension: 'stock_value' } },
  ],
};

const legacyId = 'a8bb1bc7-a1d5-4ea5-9268-6b1b7c0a3442';
const unsupportedId = 'a8bb1bc7-a1d5-4ea5-9268-6b1b7c0a3443';
const legacyDashboard: Dashboard = { ...dashboard, id: legacyId, name: 'Legacy only', widgets: [dashboard.widgets[0]!] };
const unsupportedDashboard: Dashboard = { ...dashboard, id: unsupportedId, name: 'Unsupported query', widgets: [{
  ...dashboard.widgets[1]!, queryDefinition: { ...dashboard.widgets[1]!.queryDefinition!, dataset: 'unsupported' },
}] };
const otherOrganizationDashboard: Dashboard = { ...dashboard, organizationId: 'other', name: 'Other organization' };

async function installReadOnlyDashboard(page: import('@playwright/test').Page) {
  const writes: string[] = [];
  let northstarDashboard = dashboard;
  await page.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') writes.push(`${request.method()} ${path}`);
    if (path === '/api/identity') return route.fulfill({ json: { userId: 'sample-viewer', displayName: 'Sample Viewer' } });
    if (path === '/api/organizations') return route.fulfill({ json: [{ id: 'northstar', name: 'Northstar Commerce', role: 'viewer' }, { id: 'other', name: 'Other organization', role: 'viewer' }] });
    if (path === '/api/organizations/northstar/dashboards') return route.fulfill({ json: [dashboard, legacyDashboard, unsupportedDashboard] });
    if (path === `/api/organizations/northstar/dashboards/${dashboardId}`) return route.fulfill({ json: northstarDashboard });
    if (path === `/api/organizations/northstar/dashboards/${legacyId}`) return route.fulfill({ json: legacyDashboard });
    if (path === `/api/organizations/northstar/dashboards/${unsupportedId}`) return route.fulfill({ json: unsupportedDashboard });
    if (path === '/api/organizations/other/dashboards') return route.fulfill({ json: [otherOrganizationDashboard] });
    if (path === `/api/organizations/other/dashboards/${dashboardId}`) return route.fulfill({ json: otherOrganizationDashboard });
    return route.fulfill({ status: 403, json: { title: 'Forbidden' } });
  });
  return { writes, setNorthstarDashboard: (next: Dashboard) => { northstarDashboard = next; } };
}

test('EXP-07 unifies consumer filters and reports real per-card scope in standalone and embedded dashboards', async ({ page }, info) => {
  test.setTimeout(180_000);
  const { writes, setNorthstarDashboard } = await installReadOnlyDashboard(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/#/organization/northstar/dashboard/${dashboardId}`);

  const filterPanel = page.locator('.dashboard-consumer-filter');
  await expect(filterPanel.locator('summary')).toContainText('Dashboard filters');
  await filterPanel.locator('summary').press('Enter');
  await expect(filterPanel).toHaveAttribute('open', '');
  await expect(page.getByText(/Authored query preview|Experimental business filters|Experimental reporting period/)).toHaveCount(0);
  await expect(page.locator('.query-preview')).toHaveCount(0);

  const calendar = filterPanel.locator('.reporting-calendar');
  await calendar.getByRole('combobox', { name: 'Reporting period' }).selectOption('custom');
  await calendar.getByLabel('Start date and time', { exact: true }).fill('2026-11-18T00:00');
  await calendar.getByLabel('End date and time (exclusive)').fill('2026-11-21T00:00');
  await calendar.getByRole('button', { name: 'Apply reporting period' }).press('Enter');

  const business = filterPanel.locator('.field-filter-builder');
  const dimensions = business.getByRole('combobox', { name: 'Business dimension' });
  await expect(dimensions.locator('option')).toHaveCount(8);
  await dimensions.selectOption('customer_id');
  await business.getByRole('combobox', { name: 'Filter comparison' }).selectOption('Equal');
  await business.getByRole('textbox', { name: 'Filter value' }).fill('C-103');
  await business.getByRole('button', { name: 'Apply filter' }).press('Enter');

  const sales = page.getByRole('article', { name: 'Saved sales query' });
  const inventory = page.getByRole('article', { name: 'Saved inventory query' });
  const legacy = page.getByRole('article', { name: 'Legacy revenue' });
  await expect(sales).toContainText('Open');
  await expect(sales).toContainText('2,400');
  await expect(sales).toContainText('Applied 1 typed filter before aggregation.');
  await expect(sales).toContainText('Reporting period applied before aggregation.');
  await expect(inventory).toContainText('Adapters');
  await expect(inventory).toContainText('Unchanged: no typed filters could be applied.');
  await expect(inventory).toContainText('no approved reporting-time mapping');
  await expect(legacy).toContainText('Business filters and reporting period are not applied');
  await expect(page.getByText(/Saved revision 7/)).toBeVisible();
  await expect(page.locator('.consumer-filters')).toContainText('Sample month and channel filters');
  await expect(writes).toEqual([]);

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    const bounds = await filterPanel.evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth,
      document: node.ownerDocument.documentElement.scrollWidth, viewport: node.ownerDocument.defaultView!.innerWidth }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 1);
    expect(bounds.document).toBeLessThanOrEqual(bounds.viewport + 1);
    const path = info.outputPath(`exp07-standalone-${width}.png`);
    await page.screenshot({ path, animations: 'disabled', fullPage: true });
    await info.attach(`exp07-standalone-${width}`, { path, contentType: 'image/png' });
  }
  await page.emulateMedia({ forcedColors: 'active' });
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(accessibility.violations.map(item => item.id)).toEqual([]);
  const forced = info.outputPath('exp07-standalone-forced-colors.png');
  await page.screenshot({ path: forced, animations: 'disabled', fullPage: true });
  await info.attach('exp07-standalone-forced-colors', { path: forced, contentType: 'image/png' });

  const editFilter = business.getByRole('button', { name: 'Edit', exact: true });
  await editFilter.click();
  await business.getByRole('textbox', { name: 'Filter value' }).fill('C-999');
  await business.getByRole('button', { name: 'Save filter' }).press('Enter');
  await expect(sales).toHaveAttribute('data-availability', 'no-match');
  await expect(sales).toContainText('No matching records.');
  const remove = business.getByRole('button', { name: 'Remove Customer is C-999', exact: true });
  await remove.focus();
  await remove.press('Enter');
  await expect(business.getByLabel('Business dimension')).toBeFocused();
  await expect(sales).toContainText('1 fictional record');
  // Regression: minute-only input matches a stored seconds-qualified instant.
  await dimensions.selectOption('ordered_at');
  await business.getByRole('textbox', { name: 'Filter value (UTC)' }).fill('2026-11-18T08:15');
  await business.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(sales).toContainText('1 fictional record');
  await editFilter.click();
  await expect(business.getByRole('textbox', { name: 'Filter value (UTC)' })).toHaveValue('2026-11-18T08:15Z');
  await business.getByRole('combobox', { name: 'Filter comparison' }).selectOption('In');
  await business.getByRole('textbox', { name: 'Filter values' }).fill('2026-11-18T00:15:00-08:00\n2026-11-22T16:00Z');
  await business.getByRole('button', { name: 'Save filter' }).press('Enter');
  await expect(sales).toContainText('1 fictional record');
  await editFilter.click();
  await expect(business.getByRole('textbox', { name: 'Filter values' })).toHaveValue('2026-11-18T00:15:00-08:00\n2026-11-22T16:00Z');
  await business.getByRole('button', { name: 'Save filter' }).press('Enter');
  await expect(sales).toContainText('1 fictional record');
  await filterPanel.locator('summary').press('Enter');
  const activeSummary = page.getByRole('region', { name: 'Active dashboard selections' });
  await expect(activeSummary).toBeVisible();
  await expect(activeSummary).toContainText('2026-11-18T00:00');
  await expect(activeSummary).toContainText('2026-11-18T00:15:00-08:00');
  await activeSummary.getByRole('button', { name: /Remove Order time/ }).press('Enter');
  await expect(filterPanel.locator('summary')).toBeFocused();
  await expect(filterPanel).not.toHaveAttribute('open', '');
  await activeSummary.getByRole('button', { name: 'Clear reporting period' }).press('Enter');
  await expect(filterPanel.locator('summary')).toBeFocused();
  await expect(sales).toContainText('4 fictional records');
  await expect(calendar).toHaveCount(1);
  await expect(business).toHaveCount(1);

  // State boundaries: navigate in the existing standalone application rather than reload.
  await filterPanel.locator('summary').press('Enter');
  await dimensions.selectOption('customer_id');
  await business.getByRole('textbox', { name: 'Filter value' }).fill('C-103');
  await business.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(sales).toContainText('1 fictional record');
  await page.evaluate(id => { location.hash = `/organization/northstar/dashboard/${id}`; }, legacyId);
  await expect(page.getByRole('heading', { name: 'Legacy only', exact: true })).toBeVisible();
  await expect(filterPanel).toHaveCount(0);
  await page.evaluate(id => { location.hash = `/organization/northstar/dashboard/${id}`; }, unsupportedId);
  await expect(page.getByRole('heading', { name: 'Unsupported query', exact: true })).toBeVisible();
  await filterPanel.locator('summary').press('Enter');
  await expect(filterPanel).toContainText('No supported saved query-backed cards');
  await expect(filterPanel.getByRole('combobox', { name: 'Business dimension' })).toHaveCount(0);
  await expect(filterPanel.getByRole('combobox', { name: 'Reporting period' })).toHaveCount(0);
  await page.evaluate(id => { location.hash = `/organization/northstar/dashboard/${id}`; }, dashboardId);
  await expect(sales).toContainText('4 fictional records');
  await filterPanel.locator('summary').press('Enter');
  await business.getByRole('textbox', { name: 'Filter value' }).fill('C-103');
  await business.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(sales).toContainText('1 fictional record');
  await page.evaluate(id => { location.hash = `/organization/other/dashboard/${id}`; }, dashboardId);
  await expect(page.getByRole('heading', { name: 'Other organization', exact: true })).toBeVisible();
  await expect(sales).toContainText('4 fictional records');
  await expect(page.getByRole('region', { name: 'Active dashboard selections' })).toContainText('No business filters.');
  await expect(page.getByText(/Saved revision 7/)).toBeVisible();
  await expect(writes).toEqual([]);

  await page.emulateMedia({ forcedColors: 'none' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/sample-host.html');
  await expect(page.locator('#host-status')).toContainText('Reporting periods and business filters reset when switching dashboards');
  const frame = page.frameLocator('.host-frame');
  const embeddedFilter = frame.locator('.dashboard-consumer-filter');
  await expect(embeddedFilter.locator('summary')).toContainText('Dashboard filters');
  await embeddedFilter.locator('summary').press('Enter');
  await frame.getByRole('article', { name: 'Saved sales query' }).getByText('Open').waitFor();
  const embeddedBusiness = embeddedFilter.locator('.field-filter-builder');
  await embeddedBusiness.getByRole('combobox', { name: 'Business dimension' }).selectOption('customer_id');
  await embeddedBusiness.getByRole('textbox', { name: 'Filter value' }).fill('C-102');
  await embeddedBusiness.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(frame.getByRole('article', { name: 'Saved sales query' })).toContainText('800');
  const embeddedCalendar = embeddedFilter.locator('.reporting-calendar');
  const embeddedSales = frame.getByRole('article', { name: 'Saved sales query' });
  // The independently reset calendar and business builder must never duplicate.
  await expect(embeddedCalendar).toHaveCount(1);
  await expect(embeddedBusiness).toHaveCount(1);
  await embeddedCalendar.getByRole('combobox', { name: 'Reporting period' }).selectOption('custom');
  await embeddedCalendar.getByLabel('Start date and time', { exact: true }).fill('2026-11-10T00:00');
  await embeddedCalendar.getByLabel('End date and time (exclusive)').fill('2026-11-11T00:00');
  await embeddedCalendar.getByRole('button', { name: 'Apply reporting period' }).press('Enter');
  await expect(embeddedSales).toContainText('800');
  await expect(embeddedSales).toContainText('Reporting period applied before aggregation.');
  await expect(frame.getByRole('article', { name: 'Saved inventory query' })).toContainText('Unchanged: no typed filters could be applied.');
  await expect(frame.getByRole('article', { name: 'Legacy revenue' })).toContainText('Business filters and reporting period are not applied');

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => embeddedFilter.evaluate(node => Math.max(node.scrollWidth - node.clientWidth,
      node.ownerDocument.documentElement.scrollWidth - node.ownerDocument.defaultView!.innerWidth))).toBeLessThanOrEqual(1);
    const path = info.outputPath(`exp07-embedded-${width}.png`);
    await page.screenshot({ path, animations: 'disabled', fullPage: true });
    await info.attach(`exp07-embedded-${width}`, { path, contentType: 'image/png' });
  }
  await page.emulateMedia({ forcedColors: 'active' });
  const embeddedAccessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(embeddedAccessibility.violations.map(item => item.id)).toEqual([]);
  await embeddedBusiness.getByRole('button', { name: 'Edit', exact: true }).press('Enter');
  await embeddedBusiness.getByRole('textbox', { name: 'Filter value' }).fill('C-999');
  await embeddedBusiness.getByRole('button', { name: 'Save filter' }).press('Enter');
  await expect(embeddedSales).toHaveAttribute('data-availability', 'no-match');
  await embeddedFilter.locator('summary').press('Enter');
  const embeddedSummary = frame.getByRole('region', { name: 'Active dashboard selections' });
  await expect(embeddedSummary).toContainText('Customer is C-999');
  const embeddedForced = info.outputPath('exp07-embedded-forced-colors.png');
  await page.screenshot({ path: embeddedForced, animations: 'disabled', fullPage: true });
  await info.attach('exp07-embedded-forced-colors', { path: embeddedForced, contentType: 'image/png' });
  await embeddedSummary.getByRole('button', { name: 'Remove Customer is C-999' }).press('Enter');
  await expect(embeddedFilter.locator('summary')).toBeFocused();
  await expect(embeddedFilter).not.toHaveAttribute('open', '');
  await expect(embeddedSales).toContainText('1 fictional record');
  await embeddedSummary.getByRole('button', { name: 'Clear reporting period' }).press('Enter');
  await expect(embeddedFilter.locator('summary')).toBeFocused();
  await expect(embeddedSales).toContainText('4 fictional records');
  await expect(embeddedCalendar).toHaveCount(1);
  await expect(embeddedBusiness).toHaveCount(1);

  // A definition refresh in the same embedded viewer must not discard active
  // restrictions when the only compatible saved card disappears.
  await embeddedFilter.locator('summary').press('Enter');
  await embeddedBusiness.getByRole('combobox', { name: 'Business dimension' }).selectOption('customer_id');
  await embeddedBusiness.getByRole('textbox', { name: 'Filter value' }).fill('C-102');
  await embeddedBusiness.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await embeddedFilter.locator('summary').press('Enter');
  await expect(embeddedSummary).toContainText('Customer is C-102');
  setNorthstarDashboard({ ...dashboard, revision: 8, widgets: legacyDashboard.widgets });
  await frame.getByRole('button', { name: 'Reload dashboard definition' }).click();
  await expect(frame.getByText(/Saved revision 8/)).toBeVisible();
  await expect(embeddedSales).toHaveCount(0);
  await expect(embeddedSummary).toContainText('Customer is C-102');
  await expect(embeddedSummary).toContainText('Not applicable to current supported cards');
  await embeddedFilter.locator('summary').press('Enter');
  await expect(embeddedBusiness.getByRole('combobox', { name: 'Business dimension' })).toHaveCount(0);
  await embeddedFilter.locator('summary').press('Enter');
  await embeddedSummary.getByRole('button', { name: 'Clear all dashboard selections' }).press('Enter');
  await expect(embeddedFilter).toHaveCount(0);
  await expect(frame.locator('.consumer-guidance summary')).toBeFocused();

  // Return to the mixed dashboard and verify real host switching resets raw selections.
  setNorthstarDashboard(dashboard);
  await frame.getByRole('button', { name: 'Reload dashboard definition' }).click();
  await expect(embeddedSales).toContainText('4 fictional records');
  await embeddedFilter.locator('summary').press('Enter');
  await embeddedBusiness.getByRole('textbox', { name: 'Filter value' }).fill('C-102');
  await embeddedBusiness.getByRole('button', { name: 'Apply filter' }).press('Enter');
  await expect(embeddedSales).toContainText('1 fictional record');
  await page.getByRole('link', { name: 'Legacy only', exact: true }).click();
  await expect(frame.getByRole('heading', { name: 'Legacy only', exact: true })).toBeVisible();
  await expect(embeddedFilter).toHaveCount(0);
  await page.getByRole('link', { name: 'Mixed filter scope', exact: true }).click();
  await expect(embeddedSales).toContainText('4 fictional records');
  await expect(embeddedSummary).toContainText('No business filters.');
  await expect(writes).toEqual([]);
});
