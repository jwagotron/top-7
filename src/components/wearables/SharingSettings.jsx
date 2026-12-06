import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { SHARE_CATEGORIES, describeSharing, normalizeSharing, revokeAllSharing } from '@/lib/wearables/sharing';
import { updateSharing } from '@/lib/wearables/api';

/**
 * What the coach sees, with per-category switches and a one-tap "stop sharing".
 * Calls onChange(sharing) after a successful save.
 */
export default function SharingSettings({ sharing, onChange, title = '3. What your coach can see' }) {
  const [state, setState] = useState(normalizeSharing(sharing));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNote, setSavedNote] = useState('');

  const save = async (next) => {
    const prev = state;
    setState(next);
    setSaving(true);
    setError('');
    setSavedNote('');
    try {
      const res = await updateSharing(next);
      onChange?.(next);
      setSavedNote(res?.previewOnly ? 'Preview only: not saved yet.' : 'Saved.');
    } catch (err) {
      setState(prev);
      setError(err?.message || 'Could not save sharing settings. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const { shared, notShared } = describeSharing(state);

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-3">
          {SHARE_CATEGORIES.map((c) => (
            <li key={c.key} className="flex items-start justify-between gap-3">
              <div>
                <Label htmlFor={`share-${c.key}`} className="font-medium text-sm">{c.label}</Label>
                <p className="text-xs text-muted-foreground">{c.description}</p>
              </div>
              <Switch
                id={`share-${c.key}`}
                checked={state[c.key]}
                disabled={saving}
                onCheckedChange={(v) => save({ ...state, [c.key]: v })}
                aria-label={`Share ${c.label} with coach`}
              />
            </li>
          ))}
        </ul>
        <div className="rounded-lg bg-muted/50 border border-border p-3 text-xs space-y-1">
          <p><strong>Your coach sees:</strong> {shared.length ? shared.join(', ') : 'nothing from your watch'}.</p>
          <p><strong>Never shared:</strong> {notShared.length ? notShared.join(', ') : 'nothing is hidden'}. Raw device files are never shown to coaches.</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => save(revokeAllSharing())}>
            Stop sharing everything
          </Button>
          {savedNote && <span className="text-xs text-muted-foreground" role="status">{savedNote}</span>}
          {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
        </div>
      </CardContent>
    </Card>
  );
}
