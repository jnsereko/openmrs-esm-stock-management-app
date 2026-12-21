import { describe, expect, it } from 'vitest';
import { withoutHiddenOperationTypes } from './hidden-operation-types';

const types = [
  { operationType: 'receipt', name: 'Receipt' },
  { operationType: 'requisition', name: 'Requisition' },
  { operationType: 'transferout', name: 'Transfer Out' },
];

describe('withoutHiddenOperationTypes', () => {
  it('keeps every type when none is hidden', () => {
    expect(withoutHiddenOperationTypes(types, [])).toEqual(types);
    expect(withoutHiddenOperationTypes(types, undefined)).toEqual(types);
  });

  it('leaves out the hidden types, whatever the case or spacing of their codes', () => {
    expect(withoutHiddenOperationTypes(types, [' Requisition ', 'TRANSFEROUT']).map((type) => type.name)).toEqual([
      'Receipt',
    ]);
  });

  it('gives an empty list when there are no types', () => {
    expect(withoutHiddenOperationTypes(undefined, ['receipt'])).toEqual([]);
  });
});
