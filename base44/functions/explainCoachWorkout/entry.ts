import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';

/**
 * AI Coach: "Explain Like I'm New to XC".
 * Core InvokeLLM is blocked from direct browser calls, so the client calls this
 * backend function instead. Only signed-in users may call it, and only a fixed
 * allowlist of anonymous training numbers is forwarded to the model. The prompt
 * is built here on the server, never taken from the client.
 */
const ALLOWED = ['vdot', 'pr_distance', 'pr_time_sec', 'vo2_max', 'avg_weekly_miles', 'readiness_score', 'sleep_hours', 'season_phase', 'experience_level', 'workout_summary'];
const NUM_RANGE = {
  vdot: [15, 90], pr_time_sec: [60, 20000], vo2_max: [20, 90], avg_weekly_miles: [0, 200],
  readiness_score: [0, 100], sleep_hours: [0, 24],
};

function clean(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const k of ALLOWED) {
    const v = input[k];
    if (v == null) continue;
    if (NUM_RANGE[k]) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= NUM_RANGE[k][0] && n <= NUM_RANGE[k][1]) out[k] = Math.round(n * 10) / 10;
    } else if (typeof v === 'string') {
      const s = v.replace(/[^A-Za-z0-9 +×x/,.%–-]/g, '').slice(0, 160).trim();
      if (s) out[k] = s;
    }
  }
  return out;
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const anon = clean(body?.data);
    if (!Object.keys(anon).length) return Response.json({ error: 'No training data provided' }, { status: 400 });

    const prompt = [
      'You are helping a brand-new high school cross country coach who has never coached before.',
      'Using ONLY this anonymized training data (JSON), write 3 short, plain-English sentences:',
      '1) what this training is trying to accomplish, 2) one thing the coach should watch for, 3) one encouraging tip.',
      'Do not invent athlete names, medical claims, or numbers that are not given. No markdown.',
      JSON.stringify(anon),
    ].join('\n');

    const res = await base44.asServiceRole.integrations.Core.InvokeLLM({ prompt });
    const text = typeof res === 'string' ? res : (res?.explanation || res?.text || res?.output || '');
    if (!text) return Response.json({ error: 'Empty explanation' }, { status: 502 });
    // Always return clean plain text: strip any HTML tags, escaped tags, or markdown bold.
    let plain = String(text).slice(0, 1200);
    for (let i = 0; i < 2; i++) plain = plain.replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&nbsp;/gi, ' ');
    plain = plain.replace(/<\/?[a-zA-Z][^>]*>/g, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
    if (!plain) return Response.json({ error: 'Empty explanation' }, { status: 502 });
    return Response.json({ explanation: plain });
  } catch (error) {
    console.error('[explainCoachWorkout] error:', error?.message);
    return Response.json({ error: 'Explanation unavailable' }, { status: 502 });
  }
});
