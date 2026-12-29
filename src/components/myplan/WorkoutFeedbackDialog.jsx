import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { containsObjectionableLanguage, OBJECTIONABLE_MESSAGE } from '@/lib/moderation';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

const ENERGY = ['great', 'good', 'okay', 'tired', 'exhausted'];
const SORENESS = ['none', 'mild', 'moderate', 'severe'];
const EMPTY = { rpe: null, soreness: '', energy_level: '', notes: '' };

function Chip({ active, onClick, children, className }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'px-2.5 py-1 rounded-full text-xs font-medium border transition-all capitalize',
        active ? 'bg-primary/15 border-primary/40 text-primary' : 'bg-muted border-transparent text-muted-foreground hover:bg-muted/80',
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * Post-workout check-in sent to the coach: effort (RPE), soreness, energy and notes.
 * Saved as an AthleteFeedback record for the planned workout.
 */
export default function WorkoutFeedbackDialog({ open, onOpenChange, workout, athleteEmail, onSent }) {
  const qc = useQueryClient();
  const [feedback, setFeedback] = useState(EMPTY);

  useEffect(() => {
    if (open) setFeedback(EMPTY);
  }, [open, workout?.id]);

  const sendMut = useMutation({
    mutationFn: () => {
    if (containsObjectionableLanguage(feedback.notes)) {
      toast.error(OBJECTIONABLE_MESSAGE);
      throw new Error(OBJECTIONABLE_MESSAGE);
    }
    return base44.entities.AthleteFeedback.create({
      workout_id: workout.id,
      athlete_email: athleteEmail,
      rpe: feedback.rpe || undefined,
      soreness: feedback.soreness || undefined,
      energy_level: feedback.energy_level || undefined,
      notes: feedback.notes.trim() || undefined,
      completion_status: 'completed',
    });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['athlete-feedback-workout', workout.id, athleteEmail] });
      qc.invalidateQueries({ queryKey: ['athlete-feedback'] });
      toast.success('Feedback sent to your coach');
      onSent?.();
      onOpenChange(false);
    },
    onError: () => toast.error('Could not send feedback. Please try again.'),
  });

  const set = (k, v) => setFeedback(p => ({ ...p, [k]: p[k] === v ? EMPTY[k] : v }));
  const hasAnything = feedback.rpe || feedback.soreness || feedback.energy_level || feedback.notes.trim();

  return (
    <Dialog open={open} onOpenChange={(v) => !sendMut.isPending && onOpenChange(v)}>
      <DialogContent className="max-w-md" data-testid="workout-feedback-dialog">
        <DialogHeader>
          <DialogTitle>How did it go?</DialogTitle>
          <DialogDescription>
            {workout?.title ? `${workout.title} is marked complete. ` : ''}A quick check-in helps your coach adjust your training.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-foreground">Effort (RPE 1–10)</p>
            <div className="flex gap-1 flex-wrap" role="group" aria-label="Effort (RPE 1 to 10)">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={feedback.rpe === n}
                  onClick={() => set('rpe', n)}
                  className={cn('w-8 h-8 rounded-lg text-xs font-bold border transition-all',
                    feedback.rpe === n ? 'bg-primary text-white border-primary' : 'bg-muted border-transparent text-muted-foreground hover:bg-muted/80')}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-foreground">Soreness</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Soreness">
              {SORENESS.map(v => <Chip key={v} active={feedback.soreness === v} onClick={() => set('soreness', v)}>{v}</Chip>)}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-foreground">Energy</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Energy">
              {ENERGY.map(v => <Chip key={v} active={feedback.energy_level === v} onClick={() => set('energy_level', v)}>{v}</Chip>)}
            </div>
          </div>

          <textarea
            aria-label="Notes for your coach"
            className="w-full rounded-xl bg-card border border-border/40 px-3 py-2 text-sm resize-none outline-none focus:ring-1 focus:ring-primary/50 placeholder:text-muted-foreground/50"
            rows={2}
            placeholder="Any notes for your coach…"
            value={feedback.notes}
            onChange={e => setFeedback(p => ({ ...p, notes: e.target.value }))}
          />

          <div className="flex gap-2 justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={sendMut.isPending}>
              Skip
            </Button>
            <Button type="button" size="sm" className="gap-1.5" onClick={() => sendMut.mutate()} disabled={sendMut.isPending || !hasAnything}>
              {sendMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Send to coach
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
