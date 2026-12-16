// Base models whose identities are explicitly known from the profiles.
const knownBaseModels = new Set([
  'claude-opus-5-5', 'deepseek-v4.1-flash', 'gemini-4-argon',
  'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra',
  'kimi-k3.1-pro', 'minimax-m3.1-flash', 'qwen4-max',
]);

export function normalizeModelIdentity(model) {
  if (typeof model !== 'string' || !model.trim()) return null;
  const route = model.trim().toLowerCase().split('#', 1)[0];
  const parts = route.split('/');
  if (parts.length > 2 || parts.some(part => !part)) return null;
  const provider = parts[0];
  let base = parts.at(-1);
  const legacyVariant = /^(.*)\.(medium|high|low|minimal)$/.exec(base);
  if (legacyVariant && knownBaseModels.has(legacyVariant[1])) base = legacyVariant[1];
  if (provider === 'bearer' || !knownBaseModels.has(base)) return null;
  return base;
}

export function compareModelIdentity(left, right) {
  const a = normalizeModelIdentity(left), b = normalizeModelIdentity(right);
  if (!a || !b) return 'unverified';
  return a === b ? 'same' : 'different';
}
