import { type StockOperationType } from '../core/api/types/stockOperation/StockOperationType';

/**
 * Leaves out the operation types whose code is listed in the hiddenOperationTypes config.
 * Only for what a user can start or filter by. Existing operations of a hidden type stay listed and
 * can be opened, so don't use this on lists of operations or to look up an operation's own type.
 */
export function withoutHiddenOperationTypes<T extends Pick<StockOperationType, 'operationType'>>(
  operationTypes: Array<T> | undefined,
  hiddenOperationTypes: Array<string> | undefined,
): Array<T> {
  const hidden = new Set((hiddenOperationTypes ?? []).map((code) => code.trim().toLowerCase()));
  return (operationTypes ?? []).filter((type) => !hidden.has((type.operationType ?? '').trim().toLowerCase()));
}
