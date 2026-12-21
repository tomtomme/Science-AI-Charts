import { ModelRecord, ReasoningFilter, WeightsFilter } from '../types';

export function matchesReasoningFilter(
  model: ModelRecord,
  filter: ReasoningFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'yes') {
    return Boolean(model.reasoningLevel && model.reasoningLevel !== 'None');
  }
  return model.reasoningLevel === 'None';
}

export function matchesWeightsFilter(
  model: ModelRecord,
  filter: WeightsFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'open') {
    return model.openWeights === true;
  }
  return model.openWeights === false;
}

export function matchesModelAttributeFilters(
  model: ModelRecord,
  reasoningFilter: ReasoningFilter,
  weightsFilter: WeightsFilter
): boolean {
  return (
    matchesReasoningFilter(model, reasoningFilter) &&
    matchesWeightsFilter(model, weightsFilter)
  );
}
