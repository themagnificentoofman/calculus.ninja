// The stored `all` selection samples across topics; it does not promise one
// question from each topic. Keep its public name shared across round surfaces.
export const ROUND_TOPIC_OPTIONS = Object.freeze([
  {value: 'all', label: 'Mixed Topics'},
  {value: 'integration', label: 'Integration'},
  {value: 'differentiation', label: 'Differentiation'},
  {value: 'limits', label: 'Limits'},
  {value: 'series', label: 'Series'},
  {value: 'differential equations', label: 'Differential Equations'},
  {value: 'multivariable', label: 'Multivariable Calculus'},
].map(option => Object.freeze(option)));

const labels = new Map(ROUND_TOPIC_OPTIONS.map(({value, label}) => [value, label]));
export function roundTopicLabel(value, fallback = 'Unknown topic') {
  return labels.get(value) ?? fallback;
}
