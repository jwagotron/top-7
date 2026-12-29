import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { displayName } from '@/lib/displayName';
import { useSafety } from '@/components/safety/SafetyActions';
import { containsObjectionableLanguage, OBJECTIONABLE_MESSAGE } from '@/lib/moderation';
import { toast } from 'sonner';

export default function CoachNoteForm({ athleteEmail, onClose }) {
  const { user } = useAuth();
  const [note, setNote] = useState('');
  const qc = useQueryClient();
  const { blocked } = useSafety(user?.email);

  const mut = useMutation({
    mutationFn: () => {
      if (containsObjectionableLanguage(note)) {
        toast.error(OBJECTIONABLE_MESSAGE);
        throw new Error(OBJECTIONABLE_MESSAGE);
      }
      if (blocked.has(String(athleteEmail || '').toLowerCase())) {
        const msg = 'You blocked this user. Unblock them from Messages to send a message.';
        toast.error(msg);
        throw new Error(msg);
      }
      return base44.entities.CoachMessage.create({
      sender_email: user?.email,
      sender_name: displayName(user),
      recipient_email: athleteEmail,
      subject: 'Coach Note',
      body: note,
    });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['messages'] }); onClose(); },
    onError: (e) => toast.error(e?.message || 'Could not send note.'),
  });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add Coach Note</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label>Note for {athleteEmail}</Label><Textarea value={note} onChange={e => setNote(e.target.value)} rows={4} placeholder="Write a note or feedback for this athlete…" /></div>
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => mut.mutate()} disabled={!note.trim()}>Send Note</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}