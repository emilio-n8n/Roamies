// Jev 1.16 (TypeSafe decision model, via OpenCode Go) as the GUI grounder.
//
// Fork addition (emilio-n8n/Roamies, AGPL-3.0, upstream KenKaiii/Roamies):
// the planner LLM writes a JSON plan of named targets once; this module
// localizes each target on a fresh screenshot with Jev's native box question
// (plus an optional yes/no state check in the same call), and the caller
// clicks the box centre only when the confidence clears the threshold.
// Jev always returns a box, even when the target is absent, so the
// confidence is the guardrail: below threshold we never click, we escalate
// back to the planner with the screenshot.
//
// Measured 2026-12-19: clear UI 5/5 centres inside target in one call
// (0.81 s); dense 28 px icons 1/3, with low confidences (0.42-0.52)
// announcing the misses, against 0.71-0.94 on the easy targets. Hence the
// default threshold of 0.6.
//
// The API key is the user's own, never stored in the repo or logged. It
// comes from the environment (ROAMIES_JEV_API_KEY, or OPENCODE_GO_API_KEY /
// OPENCODE_API_KEY) or, when no env key is set, from the OpenCode Go key
// saved in Roamies' own settings (Model > Accounts) -- a Finder launch sees
// no terminal environment, so the stored key is the normal path there.
// Optional overrides: ROAMIES_JEV_ENDPOINT, ROAMIES_JEV_MODEL,
// ROAMIES_JEV_THRESHOLD.

export const JEV_ENDPOINT = 'https://opencode.ai/inference/go/systemone/v1/systemone';
export const JEV_MODEL = 'jev-1.16';
export const JEV_THRESHOLD = 0.6;

export const JEV_NO_KEY = 'Jev mode needs your OpenCode Go API key: add it in Roamies settings (Model → Accounts → OpenCode Go → Add key), or set ROAMIES_JEV_API_KEY in the environment Roamies starts with (never commit it).';

export function jevConfig(env = process.env) {
  const apiKey = env.ROAMIES_JEV_API_KEY || env.OPENCODE_GO_API_KEY || env.OPENCODE_API_KEY || '';
  const threshold = Number(env.ROAMIES_JEV_THRESHOLD);
  return {
    apiKey,
    endpoint: env.ROAMIES_JEV_ENDPOINT || JEV_ENDPOINT,
    model: env.ROAMIES_JEV_MODEL || JEV_MODEL,
    threshold: Number.isFinite(threshold) && threshold > 0 && threshold < 1 ? threshold : JEV_THRESHOLD,
  };
}

/** jevConfig, plus the stored-key fallback: when the environment carries no
 *  key, ask `storedKey` (an async () => string, wired to Roamies' saved
 *  OpenCode Go credential) and use what it returns. Env wins and the stored
 *  key is not even read then. A storedKey that throws or returns nothing
 *  leaves apiKey empty, so the caller raises JEV_NO_KEY -- never a crash,
 *  and the key itself is never logged here. */
export async function jevConfigWithFallback(env = process.env, storedKey = async () => '') {
  const cfg = jevConfig(env);
  if (cfg.apiKey) return cfg;
  try {
    const key = await storedKey();
    if (typeof key === 'string' && key.trim()) cfg.apiKey = key.trim();
  } catch { /* no stored key: the caller reports JEV_NO_KEY */ }
  return cfg;
}

/** The questions for one plan step: a box for the target, and, when the step
 *  carries an expected state, a noul riding in the same call. */
export function jevQuestions(step) {
  const questions = {};
  if (step.action !== 'verify') {
    questions.target = {
      type: 'box',
      instructions: `the UI element described as: ${step.target}. Return its tight bounding box in the image.`,
    };
  }
  if (step.expect) {
    questions.state = {
      type: 'noul',
      instructions: `Looking at the screenshot in \`image\`: ${step.expect} Answer yes only if it is clearly true right now.`,
    };
  }
  return questions;
}

/** One Jev call on one screenshot (JPEG/PNG base64). Returns the raw answers
 *  plus usage; throws with a readable message on HTTP or shape errors. The
 *  key travels in the Authorization header only. */
export async function callJev({ apiKey, endpoint, model }, imageBase64, questions, { fetchImpl = fetch, format = 'jpg' } = {}) {
  if (!apiKey) {
    throw new Error(JEV_NO_KEY);
  }
  const ref = 'img_screen';
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'User-Agent': 'roamies-jev-fork',
      'TypeSafe-Danger-Zone-Images': 'true',
    },
    body: JSON.stringify({
      model,
      state: { image: ref },
      assets: { [ref]: { kind: 'image', data_base64: imageBase64, format } },
      questions,
    }),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  if (!res.ok || !data?.answers) {
    throw new Error(`Jev call failed (HTTP ${res.status}): ${String(data?.error?.message ?? text).slice(0, 300)}`);
  }
  return { answers: data.answers, usage: data.usage ?? {} };
}

/** Read a box answer: normalized {left, top, right, bottom} fractions of the
 *  image plus its confidence, or null when the shape is unusable. A box is
 *  always returned by the model; only the confidence says whether to trust
 *  it, so a missing confidence is treated as zero, never as a pass. */
export function readBox(answer) {
  const b = answer?.box;
  if (!b || ![b.left, b.top, b.right, b.bottom].every(Number.isFinite)) return null;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const box = { left: clamp(b.left), top: clamp(b.top), right: clamp(b.right), bottom: clamp(b.bottom) };
  if (box.right <= box.left || box.bottom <= box.top) return null;
  const confidence = Number.isFinite(answer.confidence) ? answer.confidence : 0;
  return { box, confidence, centre: [(box.left + box.right) / 2, (box.top + box.bottom) / 2] };
}

/** Read a noul answer as a probability, or null. */
export function readNoul(answer) {
  return Number.isFinite(answer?.noul) ? answer.noul : null;
}

/** Decide one step from its answers. Pure, so the threshold policy is
 *  testable without a screen: click only at or above threshold, verify only
 *  on a clear yes, otherwise escalate with the reason. */
export function decideStep(step, answers, threshold = JEV_THRESHOLD) {
  const state = step.expect ? readNoul(answers?.state) : null;
  if (step.action === 'verify') {
    if (state === null) return { ok: false, reason: 'Jev returned no readable state answer.' };
    return state >= 0.5
      ? { ok: true, state }
      : { ok: false, state, reason: `Expected state looks false (yes at ${Math.round(state * 100)}%): ${step.expect}` };
  }
  const found = readBox(answers?.target);
  if (!found) return { ok: false, reason: `Jev returned no usable box for "${step.target}".` };
  if (found.confidence < threshold) {
    return {
      ok: false, ...found, state,
      reason: `Low confidence ${found.confidence.toFixed(2)} < ${threshold} for "${step.target}": not clicking. The target may be absent, tiny or ambiguous.`,
    };
  }
  if (state !== null && state < 0.5) {
    return {
      ok: false, ...found, state,
      reason: `Target found (confidence ${found.confidence.toFixed(2)}) but the expected state looks false (yes at ${Math.round(state * 100)}%): ${step.expect} Not clicking.`,
    };
  }
  return { ok: true, ...found, state };
}
