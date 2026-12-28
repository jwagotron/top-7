import { Toaster } from "@/components/ui/toaster"
import { Toaster as SonnerToaster } from "sonner"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, useLocation, Navigate } from 'react-router-dom';
import { Suspense, lazy } from 'react';
import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import AppLayout from '@/components/layout/AppLayout';
import { ThemeProvider } from '@/lib/ThemeContext';
import { RoleProvider, useRole } from '@/lib/RoleContext';
import { DEFAULT_ROUTE, isRouteAllowed } from '@/lib/roleConfig';
import OnboardingWizard from '@/components/onboarding/OnboardingWizard';
import CoachOnboarding from '@/components/onboarding/CoachOnboarding';
import AthleteSetup from '@/components/onboarding/AthleteSetup';
import { usePendingOnboarding } from '@/lib/onboardingProgress';
import JoinTeam from '@/pages/JoinTeam';
import ErrorBoundary from '@/lib/ErrorBoundary';
import { base44 } from '@/api/base44Client';
import { UserImpersonationProvider } from '@/lib/UserImpersonationContext';
import ProtectedRoute from '@/components/ProtectedRoute';
import AuthDiagnosticOverlay from '@/components/AuthDiagnosticOverlay';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import Privacy from '@/pages/Privacy';
import HealthPrivacy from '@/pages/HealthPrivacy';
import Terms from '@/pages/Terms';
import Support from '@/pages/Support';
import DeleteAccount from '@/pages/DeleteAccount';
import AuthReturn from '@/pages/AuthReturn';
import Mfa from '@/pages/Mfa';
import Landing from '@/pages/Landing';
import GuardianConfirm from '@/pages/GuardianConfirm';
import PageTitleManager from '@/components/PageTitleManager';

import Dashboard from '@/pages/Dashboard';

// Wrap lazy imports with chunk-reload recovery: if a dynamic import fails
// (stale chunk after app update), reload once to fetch fresh chunks.
const lazyWithReload = (importFn) => {
  return lazy(() =>
    importFn().catch((err) => {
      console.error('[lazy] chunk load failed, reloading:', err.message);
      // Only reload once per session to avoid infinite loops
      if (!sessionStorage.getItem('base44_chunk_reloaded')) {
        sessionStorage.setItem('base44_chunk_reloaded', '1');
        window.location.reload();
      }
      throw err;
    })
  );
};

const Workouts        = lazyWithReload(() => import('@/pages/Workouts'));
const TrainingPlans  = lazyWithReload(() => import('@/pages/TrainingPlans'));
const Analytics      = lazyWithReload(() => import('@/pages/Analytics'));
const Goals          = lazyWithReload(() => import('@/pages/Goals'));
const CoachPanel     = lazyWithReload(() => import('@/pages/CoachPanel'));
const Activities     = lazyWithReload(() => import('@/pages/Activities'));
const ActivityDetail = lazyWithReload(() => import('@/pages/ActivityDetail'));
const GarminConnect  = lazyWithReload(() => import('@/pages/GarminConnect'));
const WorkoutBuilder = lazyWithReload(() => import('@/pages/WorkoutBuilder'));
const AthleteProfile = lazyWithReload(() => import('@/pages/AthleteProfile'));
const AccountSettings = lazyWithReload(() => import('@/pages/AccountSettings'));
import AdminPanel from '@/pages/AdminPanel';
import UserProfile from '@/pages/UserProfile';
const ShoeTracker    = lazyWithReload(() => import('@/pages/ShoeTracker'));
const MyPlan         = lazyWithReload(() => import('@/pages/MyPlan'));
const Messages       = lazyWithReload(() => import('@/pages/Messages'));

const pageVariants = {
  initial: { opacity: 0, x: 12 },
  animate: { opacity: 1, x: 0 },
  exit:    { opacity: 0, x: -12 },
};

// Routes that should stay mounted for native-like tab switching
const PERSISTENT_PATHS = ['/', '/analytics', '/coach', '/settings', '/workouts', '/my-plan', '/goals', '/shoes', '/garmin', '/admin', '/workout-builder', '/profile', '/messages', '/athletes', '/athlete-profile'];

function PersistentTab({ path, element, currentPath }) {
  const isActive = path === '/' ? currentPath === '/' : currentPath.startsWith(path);
  const ref = React.useRef(null);

  // Scroll to top whenever this tab becomes active
  React.useEffect(() => {
    if (isActive && ref.current) {
      ref.current.scrollTop = 0;
    }
  }, [isActive]);

  return (
    <div
      ref={ref}
      data-persistent-scroll="true"
      data-active={isActive ? 'true' : 'false'}
      className="overscroll-contain"
      style={{
        display: isActive ? undefined : 'none',
        position: 'absolute',
        inset: 0,
        zIndex: isActive ? 1 : 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        overscrollBehaviorY: 'contain',
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {element}
    </div>
  );
}

function AnimatedRoutes() {
  const location = useLocation();
  const { role } = useRole();
  const defaultRoute = DEFAULT_ROUTE[role] || '/';
  const routeAllowed = isRouteAllowed(role, location.pathname);
  const currentPersistentPath = PERSISTENT_PATHS.find(p =>
    p === '/' ? location.pathname === '/' : location.pathname.startsWith(p)
  ) || null;
  const [visitedPersistentPaths, setVisitedPersistentPaths] = React.useState(() => new Set());
  const lastRoleRef = React.useRef(role);

  React.useEffect(() => {
    const roleChanged = lastRoleRef.current !== role;
    lastRoleRef.current = role;

    setVisitedPersistentPaths(previous => {
      const next = roleChanged ? new Set() : new Set(previous);
      if (routeAllowed && currentPersistentPath && isRouteAllowed(role, currentPersistentPath)) {
        next.add(currentPersistentPath);
      }
      return next;
    });
  }, [role, routeAllowed, currentPersistentPath]);

  // Route access must be enforced before persistent pages mount. Previously all
  // persistent pages mounted hidden, which let the wrong role execute queries
  // for Coach/Admin screens in the background.
  if (!routeAllowed) {
    return <Navigate to={defaultRoute} replace />;
  }

  // Render the current route immediately, then keep it mounted once visited.
  const canMount = (path) =>
    isRouteAllowed(role, path) && (path === currentPersistentPath || visitedPersistentPaths.has(path));
  const isPersistent = !!currentPersistentPath;

  return (
    <>
      {/* Persistent tabs — only mount pages the current role can access. */}
      <AppLayout persistent>
        <Suspense fallback={
          <div className="fixed inset-0 flex items-center justify-center app-safe-inset">
            <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
          </div>
        }>
          {canMount('/') && <PersistentTab path="/" element={<Dashboard />} currentPath={location.pathname} />}
          {canMount('/workouts') && <PersistentTab path="/workouts" element={<Workouts />} currentPath={location.pathname} />}
          {canMount('/my-plan') && <PersistentTab path="/my-plan" element={<MyPlan />} currentPath={location.pathname} />}
          {canMount('/analytics') && <PersistentTab path="/analytics" element={<Analytics />} currentPath={location.pathname} />}
          {canMount('/coach') && <PersistentTab path="/coach" element={<CoachPanel />} currentPath={location.pathname} />}
          {canMount('/settings') && <PersistentTab path="/settings" element={<AccountSettings />} currentPath={location.pathname} />}
          {canMount('/goals') && <PersistentTab path="/goals" element={<Goals />} currentPath={location.pathname} />}
          {canMount('/shoes') && <PersistentTab path="/shoes" element={<ShoeTracker />} currentPath={location.pathname} />}
          {canMount('/garmin') && <PersistentTab path="/garmin" element={<GarminConnect />} currentPath={location.pathname} />}
          {canMount('/admin') && <PersistentTab path="/admin" element={<AdminPanel />} currentPath={location.pathname} />}
          {canMount('/workout-builder') && <PersistentTab path="/workout-builder" element={<WorkoutBuilder />} currentPath={location.pathname} />}
          {canMount('/profile') && <PersistentTab path="/profile" element={<UserProfile />} currentPath={location.pathname} />}
          {canMount('/messages') && <PersistentTab path="/messages" element={<Messages />} currentPath={location.pathname} />}
          {canMount('/athletes') && <PersistentTab path="/athletes" element={<AthleteProfile />} currentPath={location.pathname} />}
          {/* Legacy athlete-profile route kept temporarily so old bookmarks fail gracefully. */}
          {canMount('/athlete-profile') && <PersistentTab path="/athlete-profile" element={<AthleteProfile />} currentPath={location.pathname} />}
        </Suspense>
      </AppLayout>

      {/* Non-persistent routes rendered normally */}
      {!isPersistent && (
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            variants={pageVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: 0.18, ease: 'easeInOut' }}
            className="min-h-screen relative"
            style={{ zIndex: 10 }}
          >
            <Suspense fallback={
              <div className="fixed inset-0 flex items-center justify-center app-safe-inset">
                <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
              </div>
            }>
              <Routes location={location}>
                <Route element={<AppLayout />}>
                  <Route path="/plans" element={<TrainingPlans />} />
                  <Route path="/activities" element={<Activities />} />
                  <Route path="/activities/:id" element={<ActivityDetail />} />
                </Route>
                <Route path="*" element={<Navigate to={defaultRoute} replace />} />
              </Routes>
            </Suspense>
          </motion.div>
        </AnimatePresence>
      )}
    </>
  );
}

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, user } = useAuth();
  const { role } = useRole();
  const location = useLocation();
  // Setup step still owed right after the role chooser (coach team setup / athlete profile + team code).
  const pendingOnboarding = usePendingOnboarding(user?.email);
  const onboardingStep = user && role && pendingOnboarding === role ? pendingOnboarding : null;

  // Comprehensive diagnostic logging for Android debugging
  if (typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) console.log('[app] AuthenticatedApp render —', {
    isLoadingPublicSettings,
    isLoadingAuth,
    authErrorType: authError?.type,
    authErrorMessage: authError?.message,
    userEmail: user?.email,
    userRole: user?.role,
    userType: user?.user_type,
    computedRole: role,
    redirectTarget: !user ? 'login' : !role ? 'onboarding' : role === 'coach' ? '/coach' : '/',
  });

  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <>
        <PageTitleManager isAuthenticated={!!user} />
        <div className="fixed inset-0 flex items-center justify-center flex-col gap-3 app-safe-inset">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
        <p className="text-xs text-muted-foreground">Loading session…</p>
        </div>
      </>
    );
  }

  if (authError?.type === 'user_not_registered') return <><PageTitleManager isAuthenticated={false} /><UserNotRegisteredError /></>;

  return (
    <>
      <PageTitleManager isAuthenticated={!!user} />
      <AuthDiagnosticOverlay />
      <Routes>
        {/* Public auth routes */}
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/join" element={<JoinTeam />} />
        <Route path="/join/:code" element={<JoinTeam />} />
        <Route path="/welcome" element={<Landing />} />

        {/* All app routes — gated by ProtectedRoute. The root URL doubles as the public product page when signed out. */}
        <Route element={<ProtectedRoute unauthenticatedElement={location.pathname === '/' ? <Landing /> : <Navigate to="/login" replace />} />}>
          {onboardingStep === 'coach' ? (
            <Route path="*" element={<CoachOnboarding userType="coach" />} />
          ) : onboardingStep === 'athlete' ? (
            <Route path="*" element={<AthleteSetup userType="athlete" />} />
          ) : role ? (
            <Route path="*" element={<AnimatedRoutes />} />
          ) : (
            <Route path="*" element={<OnboardingWizard />} />
          )}
        </Route>
      </Routes>
    </>
  );
};

// Remove one-time platform/auth bookkeeping from the visible URL after it has
// served its purpose. This keeps the address bar clean without touching real,
// shareable app parameters such as team invite codes or reset tokens.
function UrlHygiene() {
  const location = useLocation();

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let changed = false;

    for (const key of ['is_new_user', 'oauth_return']) {
      if (params.has(key)) {
        params.delete(key);
        changed = true;
      }
    }

    if (changed) {
      const query = params.toString();
      const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
      window.history.replaceState(window.history.state, document.title, cleanUrl);
    }
  }, [location.pathname, location.search]);

  return null;
}

// Public legal pages render OUTSIDE AuthProvider so they are always accessible
// — no auth loading, no error gates, no redirects. Works in incognito.
function AppContent() {
  const location = useLocation();
  const isStandalonePublic = ['/privacy', '/health-privacy', '/terms', '/support', '/delete-account', '/auth-return', '/mfa', '/guardian-consent'].some(p =>
    location.pathname === p || location.pathname.startsWith(p + '/')
  );

  if (isStandalonePublic) {
    return (
      <>
        <UrlHygiene />
        <PageTitleManager isAuthenticated={false} />
        <Routes>
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/health-privacy" element={<HealthPrivacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/support" element={<Support />} />
          <Route path="/delete-account" element={<DeleteAccount />} />
          <Route path="/auth-return" element={<AuthReturn />} />
          <Route path="/mfa" element={<Mfa />} />
          <Route path="/guardian-consent" element={<GuardianConfirm />} />
        </Routes>
      </>
    );
  }

  return (
    <>
      <UrlHygiene />
      <AuthProvider>
        <RoleProvider>
          <AuthenticatedApp />
        </RoleProvider>
      </AuthProvider>
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <UserImpersonationProvider>
          <QueryClientProvider client={queryClientInstance}>
            <Router>
              <AppContent />
              <Toaster />
              <SonnerToaster richColors position="top-right" />
            </Router>
          </QueryClientProvider>
        </UserImpersonationProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;