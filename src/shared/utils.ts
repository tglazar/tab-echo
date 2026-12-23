import { SPLIT_VIEW_ID_NONE } from './types';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidSplitViewId(
  splitViewId: unknown,
  splitViewNone = SPLIT_VIEW_ID_NONE
): splitViewId is number {
  return (
    typeof splitViewId === 'number' &&
    Number.isFinite(splitViewId) &&
    splitViewId !== splitViewNone &&
    splitViewId >= 0
  );
}

export function hasValidLastAccessed(ts: unknown): ts is number {
  return typeof ts === 'number' && Number.isFinite(ts) && ts > 0;
}
