import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fieldFilterDimensions, fieldFilterOperatorLabels, fieldFilterValueError,
  getDashboardFilterDimensions, getFieldFilterCapabilities, parseFieldFilterValues, type FieldFilter, type FieldFilterOperator,
} from './fieldFilterFixtures';
import './fieldFilterBuilder.css';

interface Props {
  filters: FieldFilter[];
  datasets: readonly string[];
  onFiltersChange: (filters: FieldFilter[]) => void;
}

const noValueOperators = new Set<FieldFilterOperator>(['IsNull', 'IsNotNull']);
export function formatFilter(filter: FieldFilter) {
  const dimension = fieldFilterDimensions.find(item => item.id === filter.dimension)?.label ?? filter.dimension;
  const value = noValueOperators.has(filter.operator) ? ''
    : filter.operator === 'In' ? ` ${filter.values.join(', ')}` : ` ${filter.values[0]}`;
  return `${dimension} ${fieldFilterOperatorLabels[filter.operator]}${value}`;
}

export function DashboardFieldFilterBuilder({ filters, datasets, onFiltersChange: setFilters }: Props) {
  const dimensions = useMemo(() => getDashboardFilterDimensions(datasets), [datasets]);
  const [dimension, setDimension] = useState(dimensions[0]?.id ?? '');
  const capabilities = useMemo(() => getFieldFilterCapabilities(dimension, datasets), [dimension, datasets]);
  const [operator, setOperator] = useState<FieldFilterOperator>(capabilities.operators[0] ?? 'Equal');
  const [rawValue, setRawValue] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [error, setError] = useState('');
  const dimensionRef = useRef<HTMLSelectElement>(null);
  const isValueFree = noValueOperators.has(operator);
  const selectedDimension = dimensions.find(item => item.id === dimension);
  const fallbackRef = useRef<HTMLHeadingElement>(null);
  // Composition can change without ending the saved viewer. Retain all active
  // restrictions; only reset an authoring draft that is no longer supported.
  useEffect(() => {
    if (!selectedDimension || !capabilities.operators.includes(operator)) {
      setDimension(selectedDimension?.id ?? dimensions[0]?.id ?? '');
      setOperator((selectedDimension ? capabilities.operators : getFieldFilterCapabilities(dimensions[0]?.id ?? '', datasets).operators)[0] ?? 'Equal');
      setEditingIndex(null);
      setRawValue('');
      setError('');
    }
  }, [selectedDimension, dimensions, capabilities, datasets, operator]);
  function focusBuilder() { (dimensionRef.current ?? fallbackRef.current)?.focus(); }

  function changeDimension(next: string) {
    setDimension(next);
    const nextCapabilities = getFieldFilterCapabilities(next, datasets);
    const nextOperator = nextCapabilities.operators.includes(operator) ? operator : nextCapabilities.operators[0] ?? 'Equal';
    setOperator(nextOperator);
    setRawValue('');
    setError('');
  }

  function resetDraft() {
    setEditingIndex(null);
    setRawValue('');
    setOperator(capabilities.operators[0] ?? 'Equal');
    setError('');
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDimension || !capabilities.operators.includes(operator)) { setError('Choose an available business dimension.'); return; }
    if (!isValueFree && selectedDimension.type === 'boolean' && rawValue === '') { setError('Choose true or false.'); return; }
    const next: FieldFilter = { dimension, type: selectedDimension.type, operator, values: parseFieldFilterValues(rawValue, selectedDimension.type, operator) };
    const validationError = fieldFilterValueError(next);
    if (validationError) { setError(validationError); return; }
    const nextFilters = editingIndex === null
      ? [...filters, next]
      : filters.map((filter, index) => index === editingIndex ? next : filter);
    setFilters(nextFilters);
    resetDraft();
  }

  function edit(index: number) {
    const filter = filters[index];
    if (!filter || !getFieldFilterCapabilities(filter.dimension, datasets).operators.includes(filter.operator)) return;
    setDimension(filter.dimension);
    setOperator(filter.operator);
    setRawValue(filter.operator === 'In' ? filter.values.join('\n') : String(filter.values[0] ?? ''));
    setEditingIndex(index);
    setError('');
    focusBuilder();
  }

  function remove(index: number) {
    const nextFilters = filters.filter((_, current) => current !== index);
    setFilters(nextFilters);
    if (editingIndex === index) resetDraft();
    else if (editingIndex !== null && editingIndex > index) setEditingIndex(editingIndex - 1);
    focusBuilder();
  }

  return <section className="field-filter-builder" aria-labelledby="business-filters-heading">
    <h3 id="business-filters-heading" ref={fallbackRef} tabIndex={-1}>Business filters</h3>
    <p className="field-filter-intro">These temporary filters apply to saved query-backed cards with compatible approved fields. Each card explains its own filter scope. They never change saved definitions or access customer data.</p>
    {dimensions.length === 0 ? <p className="field-filter-intro">No supported business dimensions on the current dashboard. Existing restrictions, if any, remain active until removed.</p> : <form className="field-filter-form" onSubmit={submit}>
      <label>Business dimension
        <select ref={dimensionRef} value={dimension} onChange={event => changeDimension(event.target.value)}>
          {dimensions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label>Comparison
        <select aria-label="Filter comparison" value={operator} onChange={event => { setOperator(event.target.value as FieldFilterOperator); setError(''); }}>
          {capabilities.operators.map(item => <option key={item} value={item}>{fieldFilterOperatorLabels[item]}</option>)}
        </select>
      </label>
      {!isValueFree && <label className="field-filter-value">Value <span>({selectedDimension?.type})</span>
        {operator === 'In' && selectedDimension?.type === 'boolean'
          ? <select aria-label="Filter values" multiple value={rawValue.split(/\r?\n/).filter(Boolean)} onChange={event => { setRawValue(Array.from(event.target.selectedOptions, option => option.value).join('\n')); setError(''); }}>
              <option value="true">True</option><option value="false">False</option>
            </select>
          : operator === 'In'
            ? <textarea aria-label="Filter values" rows={3} value={rawValue} onChange={event => { setRawValue(event.target.value); setError(''); }} placeholder="One value per line" />
          : selectedDimension?.type === 'boolean'
          ? <select aria-label="Filter value" value={rawValue} onChange={event => { setRawValue(event.target.value); setError(''); }}>
              <option value="">Choose true or false</option><option value="true">True</option><option value="false">False</option>
            </select>
          : selectedDimension?.type === 'timestamp'
            ? <input aria-label="Filter value (UTC)" type="text" placeholder="2026-11-18T08:15" value={rawValue} onChange={event => { setRawValue(event.target.value); setError(''); }} />
            : <input aria-label="Filter value" type={selectedDimension?.type === 'number' ? 'number' : 'text'} step={selectedDimension?.type === 'number' ? 'any' : undefined} value={rawValue} onChange={event => { setRawValue(event.target.value); setError(''); }} />}
        {operator === 'In' && selectedDimension?.type !== 'boolean' && <small>Enter up to 100 values, one per line.</small>}
        {operator === 'In' && selectedDimension?.type === 'boolean' && <small>Choose true, false, or both values.</small>}
        {selectedDimension?.type === 'timestamp' && <small>Enter an ISO date and time; UTC is assumed unless an explicit offset is provided.</small>}
      </label>}
      <div className="field-filter-actions">
        <button className="button" type="submit">{editingIndex === null ? 'Apply filter' : 'Save filter'}</button>
        {editingIndex !== null && <button className="button button-light" type="button" onClick={resetDraft}>Cancel edit</button>}
      </div>
      {error && <p className="field-filter-error" role="alert">{error}</p>}
    </form>}

    <section className="field-filter-active" aria-label="Active business filters">
      <div className="field-filter-active-heading">
        <h3>Active filters</h3>
        {filters.length > 0 && <button type="button" className="button button-light" onClick={() => { setFilters([]); resetDraft(); focusBuilder(); }}>Clear all</button>}
      </div>
      {filters.length === 0 ? <p>No field filters are active.</p> : <ul>
        {filters.map((filter, index) => <li key={`${filter.dimension}-${index}`}>
          <span>{formatFilter(filter)}</span>
          <button type="button" className="field-filter-edit" disabled={!getFieldFilterCapabilities(filter.dimension, datasets).operators.includes(filter.operator)} onClick={() => edit(index)}>Edit</button>
          {!getFieldFilterCapabilities(filter.dimension, datasets).operators.includes(filter.operator) && <span>Not applicable to current supported cards; retained until removed.</span>}
          <button type="button" className="field-filter-remove" aria-label={`Remove ${formatFilter(filter)}`} onClick={() => remove(index)}>Remove</button>
        </li>)}
      </ul>}
    </section>

  </section>;
}
