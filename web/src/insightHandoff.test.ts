import { describe, expect, it } from 'vitest';
import { defaultConsumerFilters } from './consumerFilters';
import { dashboardHandoffLink, dashboardHandoffNote, insightHandoffNote, viewingScope } from './insightHandoff';
import type { Dashboard } from './model';

const dashboard: Dashboard = {
  id: 'a8bb1bc7-a1d5-4ea5-9268-6b1b7c0a3441', organizationId: 'northstar',
  name: 'Business performance', description: 'Fictional performance', revision: 1,
  createdBy: 'sample', createdAt: '2026-01-01', updatedAt: '2026-01-02', widgets: [
    { id: 'revenue', title: 'Revenue over time', kind: 'area', datasetKey: 'commerce', metricKey: 'revenue', dimensionKey: 'month' },
    { id: 'orders', title: 'Orders by channel', kind: 'bar', datasetKey: 'channels', metricKey: 'orders', dimensionKey: 'channel' },
  ],
};

describe('UX-10 insight handoff contract', () => {
  const link = dashboardHandoffLink('https://example.test', '/app', dashboard);

  it('links only to the existing organization-scoped saved dashboard route', () => {
    expect(link).toBe('https://example.test/app#/organization/northstar/dashboard/a8bb1bc7-a1d5-4ea5-9268-6b1b7c0a3441');
    expect(link).not.toContain('?');
  });

  it('describes independent sample selection and states missing filters explicitly', () => {
    expect(viewingScope(defaultConsumerFilters, dashboard.widgets)).toEqual([
      'Commerce: All 12 sample months (year unspecified)',
      'Marketing channels: All channels (no dates)',
    ]);
    expect(viewingScope({ period: '3m', channel: 'Direct' }, dashboard.widgets)).toEqual([
      'Commerce: Final 3 sample months (year unspecified)',
      'Marketing channels: Direct (no dates)',
    ]);
    expect(viewingScope({ period: '3m', channel: 'Direct' }, dashboard.widgets.slice(0, 1))).toEqual([
      'Commerce: Final 3 sample months (year unspecified)',
    ]);
  });

  it('warns that a copied dashboard link never includes transient selections or access rights', () => {
    const note = dashboardHandoffNote(dashboard, 'Northstar Commerce', { period: '3m', channel: 'Direct' }, link);
    expect(note).toContain('Organization: Northstar Commerce');
    expect(note).toContain('Dashboard: Business performance');
    expect(note).toContain('Commerce: Final 3 sample months (year unspecified)');
    expect(note).toContain('Marketing channels: Direct (no dates)');
    expect(note).toContain('not preserved by this link');
    expect(note).toContain('requires authorization');
    expect(note).toContain(link);
    expect(note).not.toContain('2026-01-02');
  });

  it('includes UX-9 meaning, limitations, filter-aware coverage, and exact fictional chart values', () => {
    const note = insightHandoffNote(dashboard, 'Northstar Commerce', dashboard.widgets[0]!, { period: '3m', channel: 'Direct' }, link);
    expect(note).toContain('Visualization: Revenue over time');
    expect(note).toContain('Metric: Revenue (USD)');
    expect(note).toContain('Oct–Dec (3 fictional sample months; year unspecified)');
    expect(note).toContain('Oct: $41,400');
    expect(note).toContain('Dec: $48,300');
    expect(note).not.toContain('Jan: $18,400');
    expect(note).toContain('channel filter does not apply to commerce');
    expect(note).toContain('no customer data, live connection or refresh timestamp');
    expect(note).toContain('not preserved by this link');
  });

  it('explicitly excludes temporary query-backed selections from mixed-dashboard handoff notes', () => {
    const queryWidget = { ...dashboard.widgets[0]!, datasetKey: 'fictionalQuery' as const, metricKey: 'query', dimensionKey: 'query',
      kind: 'bar' as const, queryDefinition: { dataset: 'sales', visualization: 'bar' as const, groupByDimension: 'order_status',
        aggregate: 'sum' as const, measureDimension: 'amount' } };
    const mixed = { ...dashboard, widgets: [...dashboard.widgets, queryWidget] };
    expect(dashboardHandoffNote(mixed, 'Northstar Commerce', defaultConsumerFilters, link)).toContain('not represented in this context note or the link');
    expect(insightHandoffNote(mixed, 'Northstar Commerce', dashboard.widgets[0]!, defaultConsumerFilters, link)).toContain('not represented in this context note or the link');
    expect(insightHandoffNote(mixed, 'Northstar Commerce', queryWidget, defaultConsumerFilters, link)).toBeNull();
  });

  it('refuses to fabricate unknown insight values and does not blend rates', () => {
    const unavailable = { ...dashboard.widgets[0]!, metricKey: 'missing' };
    expect(insightHandoffNote(dashboard, 'Northstar Commerce', unavailable, defaultConsumerFilters, link)).toBeNull();
    const rate = { ...dashboard.widgets[1]!, metricKey: 'conversion' };
    const note = insightHandoffNote({ ...dashboard, widgets: [rate] }, 'Northstar Commerce', rate, defaultConsumerFilters, link);
    expect(note).toContain('Direct: 5.4%');
    expect(note).toContain('Adding or averaging rates cannot establish a combined rate');
    expect(note).not.toContain('Total conversion:');
  });

  it('keeps the saved link unpinned while identifying the revision displayed to the sender', () => {
    const newer = { ...dashboard, revision: 2, name: 'Revised business performance' };
    const earlierLink = dashboardHandoffLink('https://example.test', '/app', dashboard);
    expect(dashboardHandoffLink('https://example.test', '/app', newer)).toBe(earlierLink);
    expect(earlierLink).not.toContain('revision');
    const earlierNote = dashboardHandoffNote(dashboard, 'Northstar Commerce', defaultConsumerFilters, earlierLink);
    const newerNote = dashboardHandoffNote(newer, 'Northstar Commerce', defaultConsumerFilters, earlierLink);
    expect(earlierNote).toContain('Saved revision shown to sender: 1');
    expect(earlierNote).toContain('link may open a newer saved revision');
    expect(earlierNote).toContain('not a live or automatically updated report');
    expect(newerNote).toContain('Saved revision shown to sender: 2');
    expect(newerNote).toContain('Dashboard: Revised business performance');
    expect(earlierNote).not.toContain('Saved revision shown to sender: 2');
    expect(earlierNote).toContain(earlierLink);
  });

  it('labels exact fictional insight values with the sender-viewed saved revision', () => {
    const snapshot = insightHandoffNote(dashboard, 'Northstar Commerce', dashboard.widgets[0]!,
      { period: '3m', channel: 'Direct' }, link);
    expect(snapshot).toContain('Saved revision shown to sender: 1');
    expect(snapshot).toContain('link may open a newer saved revision');
    expect(snapshot).toContain('not a live or automatically updated report');
    expect(snapshot).toContain('Oct: $41,400');
    expect(snapshot).toContain('Marketing channels: Direct');
    expect(snapshot).not.toContain('refresh timestamp: 2026');
  });
});
