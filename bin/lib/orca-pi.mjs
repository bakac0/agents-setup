// Build a sample from resolved routes only. Pi reads the key from its own environment.
export function piExample(stack) {
  if (stack.profile !== 'work') return null;
  const models = new Map();
  const prefix = 'litellm/';
  const routes = Object.entries(stack.routes ?? {});
  const launches = Object.entries(stack.launches ?? {});
  for (const [role, route] of [...routes, ...launches]) {
    if (route?.agent !== 'pi' || typeof route.model !== 'string' || !route.model.startsWith(prefix)) continue;
    const id = route.model.slice(prefix.length);
    if (!id) continue;
    if (!models.has(id)) models.set(id, {id});
    if (role === 'vision' || role === 'vision-second-opinion') {
      models.get(id).input = ['text', 'image'];
    }
  }
  if (models.size === 0) return null;
  return {
    providers: {
      litellm: {
        baseUrl: 'https://gateway.example/v1',
        api: 'openai-completions',
        apiKey: '$LITELLM_API_KEY',
        models: [...models.values()],
      },
    },
  };
}
