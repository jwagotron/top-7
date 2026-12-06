import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { classifyAge, MIN_AGE } from '@/lib/wearables/age';
import { saveDateOfBirth } from '@/lib/wearables/api';

const MESSAGES = {
  invalid: 'Enter your date of birth as a real date.',
  future: "That date is in the future. Check your date of birth.",
  blocked_under_13: `Watch sync is only available to athletes ${MIN_AGE} and older. You can still log workouts by hand and follow your coach's plan.`,
  minor_needs_guardian: 'Because you are under 18, a parent or guardian needs to approve before any watch connects.',
  adult: 'Thanks. You can manage your own watch connections.',
};

/**
 * Step 1: date-of-birth gate. Calls onResult({status, age, dob}).
 * In preview mode the date is kept only in this browser session's memory.
 */
export default function AgeGate({ value, onResult }) {
  const [dob, setDob] = useState(value?.dob || '');
  const [result, setResult] = useState(value || null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const r = classifyAge(dob);
    if (r.status === 'invalid' || r.status === 'future') {
      setResult(r);
      return;
    }
    setSaving(true);
    try {
      await saveDateOfBirth(dob);
      const next = { ...r, dob };
      setResult(next);
      onResult?.(next);
    } catch (err) {
      setError(err?.message || 'Could not save your date of birth. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const tone = result?.status === 'adult' ? 'text-green-700 dark:text-green-400'
    : result?.status === 'minor_needs_guardian' ? 'text-foreground'
    : 'text-destructive';

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">1. Confirm your age</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="wearable-dob">Date of birth</Label>
            <Input id="wearable-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} max={new Date().toISOString().slice(0, 10)} required />
          </div>
          <Button type="submit" size="sm" disabled={!dob || saving}>{saving ? 'Saving…' : 'Continue'}</Button>
          {result && <p className={`text-sm ${tone}`} role="status">{MESSAGES[result.status]}</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </form>
      </CardContent>
    </Card>
  );
}
