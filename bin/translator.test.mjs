import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPromptHandler, createSessionCache, maskLiterals, restoreLiterals, needsTranslation, buildPrompt, extractTranslation, validateConfig} from '../plugins/translate-to-english/lib.mjs';

const config = {enabled: true, model: 'openai/gpt-6-luna', timeoutMs: 20, translateAll: false, cachePerSession: true};
const event = (text = 'Привет', sessionID = 'one') => ({sessionID, prompt: {text, displayText: text, files: [{mention: '@file'}], agents: [], skills: []}, metadata: {kept: true}});
const setup = (generate, options = {}) => {
  const warnings = [];
  return {warnings, handler: createPromptHandler({config: {...config, ...options}, generate, warn: (...args) => warnings.push(args)})};
};

test('ASCII skips inference; Cyrillic prose is detected but protected literals are ignored', async () => {
  assert.equal(needsTranslation('Fix the bug'), false);
  assert.equal(needsTranslation('Исправь ошибку'), true);
  assert.equal(needsTranslation(maskLiterals('Fix `/tmp/привет`').text), false);
  assert.equal(needsTranslation('Fix it', true), true);
  let calls = 0;
  await setup(async () => { calls++; }).handler(event('Fix the bug'));
  assert.equal(calls, 0);
});

for (const literal of ['```ts\nconst x = "Привет";\n```', '~~~sh\necho привет\n~~~', '`привет`', 'https://example.com/привет?q=1', '@agents/привет.md', '/Users/me/привет.ts', 'C:\\Users\\me\\привет.ts', './src/привет.ts', '../привет.ts', '~/привет.ts', '--dry-run']) {
  test(`literal round-trip: ${JSON.stringify(literal)}`, () => {
    const masked = maskLiterals(`Исправь ${literal} сейчас`);
    assert.equal(masked.literals.length, 1);
    assert.equal(masked.text.includes(literal), false);
    assert.equal(restoreLiterals(masked.text, masked), `Исправь ${literal} сейчас`);
  });
}

test('placeholder validation rejects missing, duplicate, corrupt and unknown placeholders', () => {
  const masked = maskLiterals('Проверь `x`');
  const token = masked.text.split(' ')[1];
  for (const text of ['Check', `${token} ${token}`, token.replace('0__', '1__'), `${token} ${masked.prefix}99__`]) {
    assert.throws(() => restoreLiterals(text, masked), /PLACEHOLDER_CORRUPTION/);
  }
});

test('existing placeholder-like literals round-trip without recursive restoration', () => {
  const original = 'Проверь `__OC_LITERAL_0__` и `__OC_LITERAL__1__`';
  const masked = maskLiterals(original);
  assert.equal(restoreLiterals(masked.text, masked), original);
});

test('prompt builder quotes input; extraction supports fenced JSON', () => {
  assert.ok(buildPrompt('a\n"b').includes(JSON.stringify('a\n"b')));
  assert.equal(extractTranslation('```json\n{"translation":"Hello"}\n```'), 'Hello');
  assert.throws(() => extractTranslation('{}'), /EMPTY_RESULT/);
});

for (const [reason, generate] of [
  ['TIMEOUT', () => new Promise(() => {})],
  ['MODEL_ERROR', async () => { throw Error('private text'); }],
  ['INVALID_JSON', async () => ({text: 'not json'})],
  ['EMPTY_RESULT', async () => ({text: '{"translation":" "}'})],
  ['DID_NOT_CHANGE', async () => ({text: '{"translation":"Привет"}'})],
  ['PLACEHOLDER_CORRUPTION', async () => ({text: '{"translation":"Hello"}'})],
]) {
  test(`${reason} fails open without mutating any prompt field or logging text`, async () => {
    const input = event(reason === 'PLACEHOLDER_CORRUPTION' ? 'Привет `code`' : 'Привет');
    const before = structuredClone(input);
    const {handler, warnings} = setup(generate);
    await handler(input);
    assert.deepEqual(input, before);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], reason);
    assert.equal(warnings[0][1], config.model);
    assert.equal(typeof warnings[0][2], 'number');
    assert.doesNotMatch(JSON.stringify(warnings), /private text|Привет|code/);
  });
}

test('timeout aborts generation and late completion cannot mutate the prompt', async () => {
  let signal, finish;
  const {handler} = setup((request, options) => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); });
  const input = event();
  const before = structuredClone(input);
  await handler(input);
  assert.equal(signal.aborted, true);
  finish({text: '{"translation":"Hello"}'});
  await Promise.resolve();
  assert.deepEqual(input, before);
});

test('cache hit avoids a second call, isolates sessions and preserves admission projections', async () => {
  let calls = 0;
  const {handler} = setup(async () => { calls++; return {text: '{"translation":"Hello"}'}; });
  const first = event();
  await handler(first);
  assert.equal(first.prompt.text, 'Hello');
  assert.equal(first.prompt.displayText, 'Hello');
  assert.deepEqual(first.prompt.files, [{}]);
  assert.deepEqual(first.metadata, {kept: true, translatedToEnglish: true});
  const second = event();
  await handler(second);
  assert.equal(second.prompt.text, 'Hello');
  assert.equal(calls, 1);
  await handler(event('Привет', 'two'));
  assert.equal(calls, 2);
});

test('disabled caching and missing session ids never share cached results', async () => {
  for (const options of [{cachePerSession: false}, {}]) {
    let calls = 0;
    const {handler} = setup(async () => { calls++; return {text: '{"translation":"Hello"}'}; }, options);
    const first = event(), second = event();
    if (options.cachePerSession !== false) { delete first.sessionID; delete second.sessionID; }
    await handler(first);
    await handler(second);
    assert.equal(calls, 2);
  }
});

test('cache respects per-session and session-count bounds and refreshes LRU reads', () => {
  const cache = createSessionCache({maxEntries: 2, maxSessions: 2});
  cache.set('a', 'first', 'one');
  cache.set('a', 'second', 'two');
  assert.equal(cache.get('a', 'first'), 'one');
  cache.set('a', 'third', 'three');
  assert.equal(cache.get('a', 'second'), undefined);
  assert.equal(cache.size('a'), 2);
  cache.set('b', 'first', 'one');
  cache.get('a', 'first');
  cache.set('c', 'first', 'one');
  assert.equal(cache.size('b'), 0);
  assert.equal(cache.sessionCount, 2);
});

test('default cache retains at most 50 entries per session', () => {
  const cache = createSessionCache();
  for (let index = 0; index < 51; index++) cache.set('one', String(index), 'value');
  assert.equal(cache.size('one'), 50);
  assert.equal(cache.get('one', '0'), undefined);
  assert.equal(cache.get('one', '50'), 'value');
});

test('enabled:false creates no handler and logs once', () => {
  const {handler, warnings} = setup(() => assert.fail('must not generate'), {enabled: false});
  assert.equal(handler, undefined);
  assert.deepEqual(warnings, [['DISABLED', config.model, 0]]);
});

test('bad config disables translation without throwing', () => {
  for (const bad of [null, [], {}, {...config, enabled: 'yes'}, {...config, timeoutMs: 0}, {...config, timeoutMs: Infinity}, {...config, model: 'bad'}, {...config, translateAll: 1}, {...config, cachePerSession: 1}]) {
    assert.equal(validateConfig(bad), false);
    const warnings = [];
    assert.equal(createPromptHandler({config: bad, generate: () => {}, warn: (...args) => warnings.push(args)}), undefined);
    assert.equal(warnings[0][0], 'INVALID_CONFIG');
  }
});
