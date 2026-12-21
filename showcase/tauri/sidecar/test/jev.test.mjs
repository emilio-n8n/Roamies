// Jev grounding (fork addition): threshold policy, box/noul reading, config.
// The safety rule under test: below threshold, or with a false expected
// state, the decision is always "do not click". Run: npm test
import assert from 'node:assert/strict';
import { callJev, decideStep, JEV_NO_KEY, jevConfig, jevConfigWithFallback, jevQuestions, readBox, readNoul } from '../jev.mjs';

const box = (confidence) => ({ target: { box: { left: 0.4, top: 0.2, right: 0.6, bottom: 0.3 }, confidence } });

// Easy target from the 2026-12-19 prototype (confidences 0.71-0.94): click.
{
  const d = decideStep({ action: 'click', target: 'the Send button' }, box(0.86));
  assert.equal(d.ok, true);
  assert.deepEqual(d.centre, [0.5, 0.25]);
}
// Dense-icon misses announced themselves at 0.42-0.52: never click there.
for (const c of [0, 0.42, 0.52, 0.59]) {
  const d = decideStep({ action: 'click', target: 'the gear icon' }, box(c));
  assert.equal(d.ok, false, `confidence ${c} must not click`);
  assert.match(d.reason, /not clicking/);
}
// Exactly at threshold clicks; a missing confidence counts as zero.
assert.equal(decideStep({ action: 'click', target: 'x' }, box(0.6)).ok, true);
assert.equal(decideStep({ action: 'click', target: 'x' }, { target: { box: { left: 0, top: 0, right: 0.1, bottom: 0.1 } } }).ok, false);
// A false expected state blocks the click even with a confident box.
{
  const d = decideStep(
    { action: 'click', target: 'the Send button', expect: 'the form is filled in' },
    { ...box(0.9), state: { noul: 0.1 } },
  );
  assert.equal(d.ok, false);
  assert.match(d.reason, /expected state/);
}
// Verify steps: clear yes passes, anything else escalates.
assert.equal(decideStep({ action: 'verify', expect: 'the dashboard is shown' }, { state: { noul: 0.98 } }).ok, true);
assert.equal(decideStep({ action: 'verify', expect: 'the dashboard is shown' }, { state: { noul: 0.3 } }).ok, false);
assert.equal(decideStep({ action: 'verify', expect: 'the dashboard is shown' }, {}).ok, false);
// Degenerate or out-of-frame boxes are refused or clamped, never trusted raw.
assert.equal(readBox({ box: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.6 }, confidence: 0.9 }), null);
assert.equal(readBox(null), null);
assert.deepEqual(readBox({ box: { left: -0.2, top: 0, right: 1.4, bottom: 0.5 }, confidence: 0.9 }).centre, [0.5, 0.25]);
assert.equal(readNoul({ noul: 0.98 }), 0.98);
assert.equal(readNoul({}), null);

// Questions: box plus noul in one call; verify asks only the noul.
assert.deepEqual(Object.keys(jevQuestions({ action: 'click', target: 'Save', expect: 'the dialog is open' })), ['target', 'state']);
assert.deepEqual(Object.keys(jevQuestions({ action: 'verify', expect: 'the dialog is open' })), ['state']);
assert.deepEqual(Object.keys(jevQuestions({ action: 'type', target: 'the email field' })), ['target']);

// Config: key from the environment only, threshold clamped to (0, 1).
assert.equal(jevConfig({}).apiKey, '');
assert.equal(jevConfig({ OPENCODE_API_KEY: 'k' }).apiKey, 'k');
assert.equal(jevConfig({ ROAMIES_JEV_API_KEY: 'a', OPENCODE_API_KEY: 'b' }).apiKey, 'a');
assert.equal(jevConfig({ ROAMIES_JEV_THRESHOLD: '0.75' }).threshold, 0.75);
assert.equal(jevConfig({ ROAMIES_JEV_THRESHOLD: '2' }).threshold, 0.6);
assert.equal(jevConfig({}).model, 'jev-1.16');

// Call shape: bearer key, image asset, danger-zone header; errors readable.
{
  let seen = null;
  const fetchImpl = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, text: async () => JSON.stringify({ answers: { target: { box: { left: 0, top: 0, right: 0.1, bottom: 0.1 }, confidence: 0.9 } }, usage: { input_tokens: 2000 } }) };
  };
  const { answers, usage } = await callJev(
    { apiKey: 'test-key', endpoint: 'https://example.invalid/jev', model: 'jev-1.16' },
    'aGVsbG8=', jevQuestions({ action: 'click', target: 'Save' }), { fetchImpl },
  );
  assert.equal(answers.target.confidence, 0.9);
  assert.equal(usage.input_tokens, 2000);
  assert.equal(seen.opts.headers.Authorization, 'Bearer test-key');
  assert.equal(seen.opts.headers['TypeSafe-Danger-Zone-Images'], 'true');
  const body = JSON.parse(seen.opts.body);
  assert.equal(body.model, 'jev-1.16');
  assert.equal(body.assets.img_screen.data_base64, 'aGVsbG8=');
  assert.equal(body.questions.target.type, 'box');
  await assert.rejects(
    callJev({ apiKey: '', endpoint: 'x', model: 'jev-1.16' }, 'AA==', {}, { fetchImpl }),
    /ROAMIES_JEV_API_KEY/,
  );
  await assert.rejects(
    callJev({ apiKey: 'k', endpoint: 'x', model: 'jev-1.16' }, 'AA==', {}, {
      fetchImpl: async () => ({ ok: false, status: 401, text: async () => '{"error":{"message":"bad key"}}' }),
    }),
    /HTTP 401.*bad key/,
  );
}

// Key resolution: env wins (stored key not even read), else the OpenCode Go
// key saved in Roamies settings, else empty so the caller raises JEV_NO_KEY.
// This is what makes jev_act work on a Finder launch, which sees no
// terminal environment. Fake keys only.
{
  let reads = 0;
  const stored = async () => { reads++; return 'fake-stored-key'; };
  assert.equal((await jevConfigWithFallback({ ROAMIES_JEV_API_KEY: 'fake-env-key' }, stored)).apiKey, 'fake-env-key');
  assert.equal(reads, 0, 'env key wins: the stored key is not read');
  assert.equal((await jevConfigWithFallback({}, stored)).apiKey, 'fake-stored-key', 'no env key: the stored OpenCode Go key is used');
  assert.equal((await jevConfigWithFallback({}, async () => '')).apiKey, '', 'neither: empty, no crash');
  assert.equal((await jevConfigWithFallback({}, async () => { throw new Error('NotLoggedInError'); })).apiKey, '', 'nothing stored throws in resolveCredentials: still empty, never a crash');
  assert.equal((await jevConfigWithFallback({})).apiKey, '', 'no storedKey dep (subagents): empty');
  assert.match(JEV_NO_KEY, /Model → Accounts → OpenCode Go → Add key/);
  assert.match(JEV_NO_KEY, /ROAMIES_JEV_API_KEY/);
}

console.log('jev grounding tests: passed');
