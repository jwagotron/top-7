import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { describeSharing } from '@/lib/wearables/sharing';
import { withdrawConsent } from '@/lib/wearables/api';

/**
 * Current consents and one-tap withdrawal (Counsel memo §2.6).
 *  - Stop sharing: coach access ends immediately.
 *  - Stop collecting: every watch service is disconnected (tokens revoked), sync and
 *    exports stop; optional deletion is completed within 45 days (backups within 6 months).
 */
export default function SharingSettings({ step, collect, share, needs = {}, onWithdrawn, mine = {} }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // describeSharing returns {shared, notShared}. (describeCategories returns {on, off}.)
  const c = describeSharing(collect);
  const s = describeSharing(share);

  const withdraw = async (kind, deleteData = false) => {
    setBusy(true);
    setMsg('');
    try {
      await withdrawConsent({ kind, deleteData });
      onWithdrawn(kind);
      setMsg(kind === 'share' ? 'Sharing stopped. Your coach no longer sees this data.'
        : deleteData ? 'Collection stopped and deletion requested. It will be completed within 45 days.'
          : 'Collection stopped and watch services disconnected.');
    } catch (err) {
      setMsg(err?.message || 'Could not update.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{step ? `${step}. ` : ''}Your choices</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p><strong>Collected:</strong> {c.shared.length ? c.shared.join(', ') : 'nothing'}{needs.collect?.length ? ' (waiting on consent)' : ''}</p>
        <p><strong>Shared with your coach:</strong> {s.shared.length ? s.shared.join(', ') : 'nothing'}{needs.share?.length ? ' (waiting on consent)' : ''}</p>
        <p className="text-xs text-muted-foreground">GPS location and routes are never collected.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy || (!s.shared.length && !mine.share)} onClick={() => withdraw('share')}>Stop sharing with coach</Button>
          <Button size="sm" variant="outline" disabled={busy || (!c.shared.length && !mine.collect)} onClick={() => withdraw('collect')}>Stop collecting</Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => withdraw('collect', true)}>Stop and delete my watch data</Button>
        </div>
        {msg && <p className="text-muted-foreground" role="status">{msg}</p>}
      </CardContent>
    </Card>
  );
}
