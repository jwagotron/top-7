import React, { useState } from 'react';

import { useAuth } from '@/lib/AuthContext';
import TopBar from '@/components/layout/TopBar';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { base44 } from '@/api/base44Client';
import { User, Shield, LogOut, Ruler, Trash2 } from 'lucide-react';
import AppearanceCard from '@/components/settings/AppearanceCard';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useUnits } from '@/hooks/useUnits';
import { useRole } from '@/lib/RoleContext';
import TeamSettingsCard from '@/components/settings/TeamSettingsCard';
import PoliciesCard from '@/components/settings/PoliciesCard';
import { toast } from 'sonner';
import { displayName } from '@/lib/displayName';

export default function AccountSettings() {
  const { user } = useAuth();
  const { role } = useRole();
  const { units, setUnits } = useUnits();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [form, setForm] = useState({
    display_name: user?.display_name || user?.full_name || '',
  });

  const handleSave = async () => {
    setSaving(true);
    try {
      await base44.auth.updateMe({ display_name: form.display_name.trim() });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      toast.error(error?.message || 'Could not save your changes. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <TopBar title="Account Settings" />
      <div className="p-4 lg:p-6 max-w-2xl mx-auto space-y-6 pb-24 lg:pb-8">

        {/* Profile */}
        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="text-base flex items-center gap-2"><User className="w-4 h-4 shrink-0" /> Profile</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center text-2xl font-bold text-primary">
                {(displayName(user) || '?')[0].toUpperCase()}
              </div>
              <div>
                <p className="font-semibold">{displayName(user) || 'No name set'}</p>
                <p className="text-sm text-muted-foreground">{user?.email}</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Display Name</Label>
              <Input value={form.display_name} maxLength={80} onChange={e => setForm(p => ({ ...p, display_name: e.target.value }))} placeholder="Your name" />
            </div>
            <Button size="lg" className="font-semibold px-8 shadow-sm" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save Changes'}
            </Button>
          </CardContent>
        </Card>

        {/* Role — read-only display */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Shield className="w-4 h-4 shrink-0" /> Role & Access</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between p-3 rounded-xl bg-muted/40 border border-border">
              <div>
                <p className="text-sm font-semibold capitalize">{role || 'Not set'}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {role === 'athlete' && 'Follow coach-assigned workouts, complete training, and track your progress.'}
                  {role === 'coach' && 'Manage athletes, assign workouts, build plans.'}
                  {role === 'admin' && 'Full access including admin panel and all tools.'}
                </p>
              </div>
              <div className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                role === 'coach' ? 'bg-secondary/10 text-secondary' :
                role === 'admin' ? 'bg-accent/10 text-accent' :
                'bg-primary/10 text-primary'
              }`}>
                {role || '—'}
              </div>
            </div>
            <p className="text-xs text-muted-foreground mt-2">Your role is permanent. Contact an admin to change it.</p>
          </CardContent>
        </Card>

        {/* Units */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Ruler className="w-4 h-4 shrink-0" /> Units</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <div>
                <p className="text-sm font-medium">Distance & Pace</p>
                <p className="text-xs text-muted-foreground">Choose how distances are displayed throughout the app.</p>
              </div>
              <div className="flex rounded-lg border border-border overflow-hidden w-full sm:w-auto">
                <button
                  onClick={() => setUnits('km')}
                  className={`flex-1 sm:flex-none px-6 py-2 text-sm font-medium transition-colors ${units === 'km' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
                >
                  km
                </button>
                <button
                  onClick={() => setUnits('mi')}
                  className={`flex-1 sm:flex-none px-6 py-2 text-sm font-medium transition-colors ${units === 'mi' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
                >
                  mi
                </button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Team */}
        <TeamSettingsCard />

        {/* Appearance */}
        <AppearanceCard />

        {/* Policies */}
        <PoliciesCard />

        {/* Logout */}
        <Card>
          <CardContent className="p-4">
            <Button variant="destructive" className="w-full gap-2" onClick={() => base44.auth.logout()}>
              <LogOut className="w-4 h-4" /> Sign Out
            </Button>
          </CardContent>
        </Card>

        {/* Delete Account */}
        <Card className="border-destructive/30">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2 text-destructive"><Trash2 className="w-4 h-4" /> Delete Account</CardTitle>
            <CardDescription>Permanently delete your account and all associated data. This cannot be undone.</CardDescription>
          </CardHeader>
          <CardContent>
            {deleteError && (
              <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {deleteError}
              </div>
            )}
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" className="border-destructive/50 text-destructive hover:bg-destructive hover:text-destructive-foreground w-full gap-2">
                  <Trash2 className="w-4 h-4" /> Delete My Account
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will permanently delete your account, all workouts, training plans, and data. This action cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    disabled={deletingAccount}
                    onClick={async (event) => {
                      event.preventDefault();
                      setDeleteError('');
                      setDeletingAccount(true);
                      try {
                        const response = await base44.functions.invoke('deleteMyAccount', {});
                        if (!response?.data?.success) {
                          throw new Error(response?.data?.error || 'Account deletion failed');
                        }
                        try {
                          localStorage.removeItem('base44_access_token');
                          localStorage.removeItem('token');
                          localStorage.removeItem('base44_session_active');
                        } catch (_) {}
                        base44.auth.logout(window.location.origin + '/');
                      } catch (error) {
                        setDeleteError(error?.message || 'We could not delete your account. Please try again or contact support.');
                        setDeletingAccount(false);
                      }
                    }}
                  >
                    {deletingAccount ? 'Deleting account…' : 'Yes, permanently delete my account'}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}