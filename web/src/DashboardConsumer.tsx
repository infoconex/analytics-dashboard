import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { ReportingCalendar } from './DashboardCalendarPicker';
import { DashboardCanvas } from './DashboardCanvas';
import { DashboardFiltersBar } from './DashboardFiltersBar';
import { DashboardFieldFilterBuilder, formatFilter } from './DashboardFieldFilterBuilder';
import { defaultConsumerFilters, toggleChannel } from './consumerFilters';
import { summarizeSampleAvailability } from './sampleAvailability';
import type { UtcRange } from './reportingCalendar';
import { getFieldFilterCapabilities, hasDashboardReportingTime, type FieldFilter } from './fieldFilterFixtures';
import { isQueryWidget, queryWidgetProblem, type QueryContext } from './queryVisualization';
import type { ConsumerFilters } from './consumerFilters';
import type { DashboardWidget } from './model';

interface Props {
  widgets: DashboardWidget[];
  updatedAt: string;
  savedRevision: number;
  /** A local view of unsaved dashboard composition, never a saved revision. */
  draftPreview?: boolean;
  editing: boolean;
  canEdit: boolean;
  onStartEdit: () => void;
  onRepair: (widget: DashboardWidget) => void;
  onChange: (widgets: DashboardWidget[]) => void;
  onEdit: (widget: DashboardWidget) => void;
  onAdd: () => void;
  onAddSaved: () => void;
  onDuplicate: (widget: DashboardWidget) => void;
  onSaveToLibrary: (widget: DashboardWidget) => void;
  onFiltersChange?: (filters: ConsumerFilters) => void;
  initialFilters?: ConsumerFilters;
  onShareInsight?: (widget: DashboardWidget, filters: ConsumerFilters) => void;
}

// Mount with a dashboard-and-organization key to keep unsaved consumer filters
// scoped to one open dashboard, not to a link or server-persisted draft.
export function DashboardConsumer({ widgets, updatedAt, savedRevision, draftPreview = false, editing, canEdit, onStartEdit, onRepair, onChange, onEdit, onAdd, onAddSaved, onDuplicate, onSaveToLibrary, onFiltersChange, onShareInsight, initialFilters }: Props) {
  const [filters, setFilters] = useState({ ...(initialFilters ?? defaultConsumerFilters) });
  const [reportingRange, setReportingRange] = useState<UtcRange | null>(null);
  const [reportingLabel, setReportingLabel] = useState('All time');
  const [businessFilters, setBusinessFilters] = useState<FieldFilter[]>([]);
  const savedViewer = !editing && !draftPreview;
  const datasets = useMemo(() => [...new Set(widgets.flatMap(widget =>
    isQueryWidget(widget) && !queryWidgetProblem(widget) && widget.queryDefinition ? [widget.queryDefinition.dataset] : []))], [widgets]);
  const hasQueryCards = widgets.some(isQueryWidget);
  const showDashboardFilters = savedViewer && (hasQueryCards || businessFilters.length > 0 || reportingRange !== null);
  const hasReportingTime = hasDashboardReportingTime(datasets);
  const [calendarReset, setCalendarReset] = useState(0);
  const [builderReset, setBuilderReset] = useState(0);
  const disclosure = useRef<HTMLElement>(null);
  const guidanceDisclosure = useRef<HTMLElement>(null);
  const pendingFocus = useRef<'guidance' | 'disclosure' | null>(null);
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    (target === 'guidance' ? guidanceDisclosure.current : disclosure.current)?.focus();
  }, [businessFilters, reportingRange]);
  function clearFromSummary(clearPeriod: boolean, nextFilters?: FieldFilter[]) {
    // Recover focus before removing the focused action; never toggle disclosure.
    const remainingRange = clearPeriod ? null : reportingRange;
    const remainingFilters = nextFilters ?? businessFilters;
    (hasQueryCards || remainingRange || remainingFilters.length ? disclosure.current : guidanceDisclosure.current)?.focus();
    if (clearPeriod) { setReportingRange(null); setReportingLabel('All time'); setCalendarReset(value => value + 1); }
    if (nextFilters) { setBusinessFilters(nextFilters); setBuilderReset(value => value + 1); }
  }
  function changeReportingRange(next: UtcRange | null, label: string) {
    if (!next && !hasQueryCards && businessFilters.length === 0) pendingFocus.current = 'guidance';
    else if (!next && !hasReportingTime) pendingFocus.current = 'disclosure';
    setReportingRange(next);
    setReportingLabel(label);
  }
  function changeBusinessFilters(next: FieldFilter[]) {
    if (!hasQueryCards && !reportingRange && next.length === 0) pendingFocus.current = 'guidance';
    setBusinessFilters(next);
  }
  // These controls unmount outside saved-dashboard viewing. Reset their lifted
  // selections as well so no invisible filter survives a return to the viewer.
  useEffect(() => {
    if (!savedViewer) {
      setReportingRange(null);
      setReportingLabel('All time');
      setBusinessFilters(current => current.length ? [] : current);
    }
  }, [savedViewer]);
  const queryContext: QueryContext = savedViewer ? { filters: businessFilters, range: reportingRange } : { filters: [], range: null };
  const hasFilters = widgets.some(widget => !isQueryWidget(widget) && (widget.datasetKey === 'commerce' || widget.datasetKey === 'channels'));
  const availability = summarizeSampleAvailability(widgets, filters, queryContext);
  const incomplete = availability.noMatch + availability.unavailable;

  function changeFilters(next: ConsumerFilters) {
    setFilters(next);
    onFiltersChange?.(next);
  }

  return <>
    {(!editing || widgets.length > 0) && <div className="dashboard-toolbar"><div className="toolbar-left"><span className="live-indicator"><span /> Static fictional sample</span><span className="toolbar-separator" /><span className="toolbar-muted"><Clock3 size={15} /> {draftPreview ? 'Last saved revision' : 'Saved revision'} {savedRevision} · Dashboard updated {new Date(updatedAt).toLocaleDateString()}{draftPreview ? ' · Draft not saved' : ''} · Sample freshness unavailable</span></div></div>}
    {!editing && <details className="consumer-guidance"><summary ref={guidanceDisclosure}>How to explore this dashboard</summary>
      <ul><li>Start with a visualization's title and “At a glance” insight when available.</li>
        <li>Choose “View data table” below a chart to see exact fictional values and use keyboard-accessible controls.</li>
        <li>{hasQueryCards ? 'Use Dashboard filters to choose a reporting period and compatible business filters for saved query-backed cards.' : 'Use available sample month and channel filters to explore matching aggregate sample charts.'} Select a marketing channel when available; remove its filter to see all channels.</li>
        <li>{canEdit ? 'For advanced composition, choose Edit dashboard above. Viewing and filtering never save changes.' : 'This is a read-only view; exploring and filtering never change the saved dashboard.'}</li></ul>
    </details>}
    {showDashboardFilters && <>
      <details className="dashboard-consumer-filter">
        <summary ref={disclosure}>Dashboard filters <span>Temporary selections for this saved dashboard</span></summary>
        <div className="dashboard-consumer-filter-content">
          <p className="dashboard-filter-handoff">Reporting periods and business filters are temporary; copied sample filter context and shared dashboard links do not include them.</p>
          {datasets.length === 0 && <p>No supported saved query-backed cards on this dashboard. Existing restrictions, if any, remain until cleared.</p>}
          {(hasReportingTime || reportingRange !== null) && <ReportingCalendar key={`calendar-${calendarReset}`} onRangeChange={changeReportingRange} />}
          {!hasReportingTime && <p>No approved reporting-time mapping on the current supported cards.{reportingRange ? ' The active restriction is retained until cleared.' : ''}</p>}
          <DashboardFieldFilterBuilder key={`business-${builderReset}`} datasets={datasets} filters={businessFilters} onFiltersChange={changeBusinessFilters} />
        </div>
      </details>
      <section className="dashboard-filter-summary" aria-label="Active dashboard selections">
        <p><strong>Reporting period:</strong> {reportingLabel}{reportingRange && <> · {reportingRange.start} to {reportingRange.end} (exclusive)</>}
          {reportingRange && !hasReportingTime && ' · Not applicable to current supported cards'}</p>
        {reportingRange && <button type="button" className="field-filter-remove" onClick={() => clearFromSummary(true)}>Clear reporting period</button>}
        {businessFilters.length === 0 ? <p>No business filters.</p> : <ul>{businessFilters.map((filter, index) =>
          <li key={`${filter.dimension}-${index}`}><span>{formatFilter(filter)}{!getFieldFilterCapabilities(filter.dimension, datasets).operators.includes(filter.operator) && ' · Not applicable to current supported cards'}</span>
            <button type="button" className="field-filter-remove" aria-label={`Remove ${formatFilter(filter)}`} onClick={() => clearFromSummary(false, businessFilters.filter((_, current) => current !== index))}>Remove</button>
          </li>)}</ul>}
        {(businessFilters.length > 0 || reportingRange) && <button type="button" className="button button-light" onClick={() => clearFromSummary(true, [])}>Clear all dashboard selections</button>}
      </section>
    </>}
    {hasFilters && <DashboardFiltersBar filters={filters} onChange={changeFilters} widgets={widgets} />}
    {!editing && incomplete > 0 && <section className="dashboard-availability" aria-label="Visualization availability">
      <p role="status" aria-live="polite" aria-atomic="true"><strong>Partial dashboard data:</strong> {availability.available} of {widgets.length} visualizations have usable sample records.
        {availability.noMatch > 0 && <> {availability.noMatch} have no records matching the selected filters.</>}
        {availability.unavailable > 0 && <> {availability.unavailable} are unavailable or unsupported.</>}
      </p>
      <p>Available visualizations remain usable. Unavailable cards are not counted as zero, and no dashboard-wide total is calculated.</p>
    </section>}
    <DashboardCanvas widgets={widgets} filters={filters} queryContext={queryContext} editing={editing} canEdit={canEdit} onStartEdit={onStartEdit} onRepair={onRepair} onEdit={onEdit} onAdd={onAdd} onAddSaved={onAddSaved} onDuplicate={onDuplicate} onSaveToLibrary={onSaveToLibrary} onChange={onChange}
      draftPreview={draftPreview} onChannelSelect={channel => changeFilters({ ...filters, channel: toggleChannel(filters.channel, channel) })}
      onPeriodReset={() => changeFilters({ ...filters, period: '12m' })}
      onShareInsight={onShareInsight ? widget => onShareInsight(widget, filters) : undefined} />
  </>;
}
