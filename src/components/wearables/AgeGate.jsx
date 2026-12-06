import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { classifyAge } from '@/lib/wearables/age';
import { saveAgeAndResidency } from '@/lib/wearables/api';

const US_STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

/**
 * Step 1: neutral age screen (Counsel memo §2.1). It asks for the date of birth without
 * hinting at any minimum age, accepts ONE submission, and then locks. Corrections go
 * through support, so a younger user can't simply try again with a different year.
 * Also asks state of residence (pilot is limited to SC).
 */
export default function AgeGate({ value, onResult }) {
  const [dob, setDob] = useState('');
  const [state, setState] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = !!value;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const res = classifyAge(dob);
    if (res.status === 'invalid' || res.status === 'future') {
      // Format problems are not an age decision, so the user can fix them.
      setError('Enter a valid date of birth.');
      return;
    }
    if (!state) { setError('Choose your state.'); return; }
    setBusy(true);
    try {
      await saveAgeAndResidency({ dob, residencyState: state });
      onResult({ status: res.status, age: res.age, residencyState: state });
    } catch (err) {
      setError(err?.message || 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (locked) {
    if (value.status === 'blocked_under_13') {
      return (
        <Card><CardContent className="p-5 text-sm text-muted-foreground">
          Watch sync isn't available for this account. You can still log workouts by hand.
        </CardContent></Card>
      );
    }
    return (
      <Card><CardContent className="p-5 text-sm text-muted-foreground">
        Age and state confirmed. If something is wrong, contact support to correct it.
      </CardContent></Card>
    );
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">1. About you</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="wearables-dob">Date of birth</Label>
            <Input id="wearables-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="max-w-xs" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wearables-state">State where you live</Label>
            <select id="wearables-state" value={state} onChange={(e) => setState(e.target.value)} required
              className="flex h-9 w-full max-w-xs rounded-md border border-input bg-transparent px-3 py-1 text-sm">
              <option value="">Choose a state</option>
              {US_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">You can only submit this once, so check it before you continue.</p>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <Button type="submit" size="sm" disabled={busy || !dob || !state}>{busy ? 'Saving…' : 'Continue'}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
