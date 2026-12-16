import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareModelIdentity} from './lib/model-identity.mjs';

test('alias-and-variant-identity compares normalized base models and ignores reasoning variants', () => {
  assert.equal(compareModelIdentity('openai/gpt-6.2-sol#high', 'litellm/gpt-6.2-sol#medium'), 'same');
  assert.equal(compareModelIdentity('moonshotai/kimi-k3.1-pro#high', 'litellm/kimi-k3.1-pro'), 'same');
  assert.equal(compareModelIdentity('openai/gpt-6.2-sol#high', 'openai/gpt-6.2-astra#high'), 'different');
  assert.equal(compareModelIdentity('openai/gpt-6.2-sol#high', 'openai/gpt-6.1-sol#high'), 'different');
  assert.equal(compareModelIdentity('litellm/deepseek-v4.1-flash#high', 'litellm/deepseek-v4.1-flash'), 'same');
  assert.equal(compareModelIdentity('litellm/qwen4-max', 'litellm/kimi-k3.1-pro'), 'different');
  assert.equal(compareModelIdentity('litellm/gemini-4-argon', 'litellm/gemini-4-argon'), 'same');
});

test('alias-and-variant-identity reports an opaque gateway model as unverified', () => {
  assert.equal(compareModelIdentity('litellm/auto#high', 'openai/gpt-6.2-sol#high'), 'unverified');
  assert.equal(compareModelIdentity('openrouter/default', 'openrouter/default'), 'unverified');
  assert.equal(compareModelIdentity('litellm/team-alias', 'litellm/team-alias'), 'unverified');
  assert.equal(compareModelIdentity('', 'openai/gpt-6.2-sol'), 'unverified');
});

test('legacy dot variants match hash variants without changing base identity', () => {
  for (const variant of ['medium', 'high', 'low', 'minimal']) {
    assert.equal(compareModelIdentity(`openai/gpt-6.1-terra.${variant}`, `openai/gpt-6.1-terra#${variant}`), 'same');
    assert.equal(compareModelIdentity(`litellm/gpt-6.1-terra.${variant}`, 'openai/gpt-6.2-sol#high'), 'different');
  }
});

test('opaque routes never establish same-model or independent identities', () => {
  for (const route of [
    'litellm/team/gpt-6.2-sol', 'openrouter/openai/gpt-6.2-sol',
    'custom/team/gpt-6.2-sol', 'bearer/gpt-6.2-sol',
    'litellm/team-alias.medium', 'openai/unknown-model.medium',
  ]) {
    assert.equal(compareModelIdentity(route, route), 'unverified', route);
    assert.equal(compareModelIdentity(route, 'openai/gpt-6.1-terra'), 'unverified', route);
  }
});
