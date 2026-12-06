import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DATA_CATEGORIES, SHARING_PRESETS, normalizeCategories, presetToCategories, CATEGORY_KEYS } from '@/lib/wearables/sharing';
import { collectNotice, shareNotice } from '@/lib/wearables/consentText';

/**
 * Prominent disclosure + affirmative consent for ONE kind (collect or share), shown
 * immediately before consent, separate from the Terms. Nothing is pre-checked and the
 * card never auto-dismisses. `allowed` limits choices (sharing can't exceed collection).
 */
export default function ConsentStep({ step, kind, audience, coachNames = [], allowed, onSubmit, onDecline, busy }) {
  const notice = useMemo(() => (kind === 'collect' ? collectNotice(audience) : shareNotice(audience, coachNames)), [kind, audience, coachNames]);
  const [picked, setPicked] = useState(() => normalizeCategories({}));
  const allowedSet = allowed ? CATEGORY_KEYS.filter((k) => allowed[k]) : CATEGORY_KEYS;
  const anyPicked = CATEGORY_KEYS.some((k) => picked[k]);

  const applyPreset = (key) => {
    const cats = presetToCategories(key);
    setPicked(normalizeCategories(Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, v && allowedSet.includes(k)]))));
  };

  return (
    <Card className="border-primary/40">
      <CardHeader><CardTitle className="text-base">{step ? `${step}. ` : ''}{notice.title}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p><strong>Who is asking:</strong> {notice.whoIsAsking}</p>
        <p>{notice.categoriesIntro}</p>
        {kind === 'share' && (
          <div className="flex flex-wrap gap-2" aria-label="Quick choices">
            {SHARING_PRESETS.map((p) => (
              <Button key={p.key} type="button" size="sm" variant="outline" onClick={() => applyPreset(p.key)}>{p.label}</Button>
            ))}
          </div>
        )}
        <fieldset className="space-y-2">
          <legend className="sr-only">Data categories</legend>
          {DATA_CATEGORIES.map((c) => {
            const disabled = !allowedSet.includes(c.key);
            return (
              <label key={c.key} className={`flex gap-2 items-start ${disabled ? 'opacity-50' : ''}`}>
                <input type="checkbox" className="mt-1" checked={!!picked[c.key]} disabled={disabled}
                  onChange={(e) => setPicked((p) => ({ ...p, [c.key]: e.target.checked }))} />
                <span><span className="font-medium">{c.label}</span><br /><span className="text-xs text-muted-foreground">{c.description}{disabled ? ' (not collected, so it cannot be shared)' : ''}</span></span>
              </label>
            );
          })}
        </fieldset>
        {notice.notCollected.map((t) => <p key={t} className="text-xs text-muted-foreground">{t}</p>)}
        {notice.sources && <p><strong>Sources:</strong> {notice.sources}</p>}
        <p><strong>Why:</strong> {notice.purposes}</p>
        <p><strong>Who receives it:</strong> {notice.recipients}</p>
        <p><strong>Changing your mind:</strong> {notice.withdraw}</p>
        <ul className="text-xs text-muted-foreground list-disc pl-4">{notice.footer.map((f) => <li key={f}>{f}</li>)}</ul>
        <p className="text-xs text-muted-foreground">Notice version {notice.version}. Full details: <a className="underline" href="/privacy">Privacy Policy</a> and <a className="underline" href="/health-privacy">Consumer Health Data Privacy Policy</a>.</p>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy || !anyPicked} onClick={() => onSubmit(picked)}>
            {kind === 'collect' ? 'I agree to collect what I ticked' : 'I agree to share what I ticked'}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={onDecline}>Not now</Button>
        </div>
      </CardContent>
    </Card>
  );
}
