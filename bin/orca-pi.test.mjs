import assert from 'node:assert/strict';
import {test} from 'node:test';
import {piExample} from './lib/orca-pi.mjs';

const pi = id => ({agent: 'pi', model: 'litellm/' + id});

test('Pi example uses only work routes targeting the LiteLLM provider', () => {
  assert.equal(piExample({profile: 'home', launches: {Lead: pi('private')}}), null);
  assert.equal(piExample({profile: 'work', routes: {}, launches: {}}), null);
  assert.equal(piExample({
    profile: 'work',
    routes: {
      research: {agent: 'pi', model: 'other/litellm/chat'},
      vision: {agent: 'claude', model: 'litellm/custom'},
      workflow: {agent: 'pi'},
    },
    launches: {Lead: pi('')},
  }), null);
});

test('Pi example combines bot and worker IDs without secrets or guessed model metadata', () => {
  const stack = {
    profile: 'work',
    routes: {
      'builder-simple': pi('shared'),
      vision: pi('shared'),
      'vision-second-opinion': pi('vendor/vision-v2'),
      analyst: pi('text'),
      reviewer: pi('text'),
    },
    launches: {Lead: pi('shared'), Research: pi('bot-only'), Ops: {agent: 'codex'}},
  };
  const original = structuredClone(stack);
  assert.deepEqual(piExample(stack), {
    providers: {
      litellm: {
        baseUrl: 'https://gateway.example/v1',
        api: 'openai-completions',
        apiKey: '$LITELLM_API_KEY',
        models: [
          {id: 'shared', input: ['text', 'image']},
          {id: 'vendor/vision-v2', input: ['text', 'image']},
          {id: 'text'},
          {id: 'bot-only'},
        ],
      },
    },
  });
  assert.deepEqual(stack, original);
});

test('image input follows the assigned Pi vision role, independent of the model name', () => {
  const stack = {
    profile: 'work',
    launches: {Research: pi('vision')},
    routes: {vision: {agent: 'pi', model: 'another/vision'}},
  };
  assert.deepEqual(piExample(stack).providers.litellm.models, [{id: 'vision'}]);
});
