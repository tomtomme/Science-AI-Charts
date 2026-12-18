/**
 * Canonicalizes confirmed vendor API <-> Open-Weights model aliases on lowercased,
 * spacing-normalized model names (after `qwen3.5` -> `qwen 3.5` splitting).
 *
 * Strictly scoped to verified identical underlying checkpoints so distinct architectures
 * (e.g. `Qwen3.5 Omni Plus`, `Qwen3.6 27B` dense, `Qwen3.6 Plus` closed API) never collide.
 */
export function applyKnownModelAliases(normalizedLower: string): string {
  let s = normalizedLower;
  // Alibaba Qwen API <-> Open-Weights equivalents
  s = s.replace(/\bqwen\s*3\.5[-\s]+plus\b/g, 'qwen 3.5 397b a17b');
  s = s.replace(/\bqwen\s*3\.5[-\s]+flash\b/g, 'qwen 3.5 35b a3b');
  s = s.replace(/\bqwen\s*3\.6[-\s]+flash\b/g, 'qwen 3.6 35b a3b');
  s = s.replace(/\bqwen\s*3\.8[-\s]+flash\b(?![-\s]+next\b)/g, 'qwen 3.8 flash next');
  return s;
}
