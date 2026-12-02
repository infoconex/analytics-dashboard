import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  getQueryPreviewAuthoringOptions, queryFixtureOptions, validatePreviewDefinition,
  type QueryPreviewDefinition,
} from './fieldFilterFixtures';

interface Contract {
  datasets: Array<{ id: string; groups: string[]; sumMeasure: string | null }>;
  rejected: { dataset: string; group: string; aggregate: string; measure: string; visualization: string };
}
const contract = JSON.parse(readFileSync(new URL('../../tests/fixtures/fictional-query-shapes.json', import.meta.url), 'utf8')) as Contract;

describe('bounded server/client fictional semantic parity contract', () => {
  it('matches all approved datasets, groups and sum measures, and rejects all other candidate combinations', () => {
    expect(queryFixtureOptions.map(option => option.id).sort()).toEqual(contract.datasets.map(dataset => dataset.id).sort());
    for (const dataset of contract.datasets) {
      const options = getQueryPreviewAuthoringOptions(dataset.id);
      expect(options?.groups.map(group => group.id).sort()).toEqual([...dataset.groups].sort());
      expect(options?.sumMeasure?.id ?? null).toBe(dataset.sumMeasure);
    }
    const datasets = [...contract.datasets.map(dataset => dataset.id), contract.rejected.dataset];
    const groups = [...new Set([...contract.datasets.flatMap(dataset => dataset.groups), contract.rejected.group])];
    const measures = [...new Set([...contract.datasets.map(dataset => dataset.sumMeasure), contract.rejected.measure])];
    for (const dataset of datasets)
    for (const groupByDimension of groups)
    for (const aggregate of ['count', 'sum', contract.rejected.aggregate])
    for (const measureDimension of measures)
    for (const visualization of ['bar', contract.rejected.visualization]) {
      const expected = contract.datasets.find(item => item.id === dataset);
      const valid = visualization === 'bar' && expected?.groups.includes(groupByDimension)
        && (aggregate === 'count' ? measureDimension === null
          : aggregate === 'sum' && expected.sumMeasure !== null && measureDimension === expected.sumMeasure);
      const definition = { dataset, groupByDimension, aggregate, measureDimension, visualization } as QueryPreviewDefinition;
      if (valid) expect(() => validatePreviewDefinition(definition), JSON.stringify(definition)).not.toThrow();
      else expect(() => validatePreviewDefinition(definition), JSON.stringify(definition)).toThrow();
    }
  });
});
