/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const StudentExamPortal = lazy(() =>
  import('./components/StudentExamPortal').then((m) => ({ default: m.StudentExamPortal }))
);
const TraineePortal = lazy(() =>
  import('./components/TraineePortal').then((m) => ({ default: m.TraineePortal }))
);

type AppRoute =
  | { mode: 'trainee'; examId: string | null }
  | { mode: 'exam'; examId: string }
  | { mode: 'admin' };

function isValidExamId(val: string | null): val is string {
  return Boolean(val && /^[a-zA-Z0-9_-]{1,128}$/.test(val));
}

function parseRouteFromLocation(): AppRoute {
  const params = new URLSearchParams(window.location.search);
  const queryExam = params.get('exam');
  const queryPortal = params.get('portal');
  const pathname = window.location.pathname;
  const hash = window.location.hash;

  // Dedicated Trainee Portal routes: /trainee, /trainee/exam/:id, /?portal=trainee, #/trainee
  const traineeExamPath = pathname.match(/^\/trainee\/exam\/([a-zA-Z0-9_-]+)\/?$/);
  if (traineeExamPath) {
    return { mode: 'trainee', examId: traineeExamPath[1] };
  }
  if (
    /^\/trainee\/?$/.test(pathname) ||
    queryPortal === 'trainee' ||
    /^#\/trainee\/?$/.test(hash)
  ) {
    return { mode: 'trainee', examId: isValidExamId(queryExam) ? queryExam : null };
  }

  // Existing direct exam links (100% preserved): /?exam=:id, /exam/:id, #/exam/:id
  if (isValidExamId(queryExam)) {
    return { mode: 'exam', examId: queryExam };
  }

  const pathMatch = pathname.match(/^\/exam\/([a-zA-Z0-9_-]+)\/?$/);
  if (pathMatch) {
    return { mode: 'exam', examId: pathMatch[1] };
  }

  const hashMatch = hash.match(/^#\/exam\/([a-zA-Z0-9_-]+)\/?$/);
  if (hashMatch) {
    return { mode: 'exam', examId: hashMatch[1] };
  }

  return { mode: 'admin' };
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRouteFromLocation());
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    if (route.mode !== 'admin') {
      setAuthReady(true);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, [route.mode]);

  useEffect(() => {
    const syncLocation = () => setRoute(parseRouteFromLocation());
    window.addEventListener('popstate', syncLocation);
    window.addEventListener('hashchange', syncLocation);
    return () => {
      window.removeEventListener('popstate', syncLocation);
      window.removeEventListener('hashchange', syncLocation);
    };
  }, []);

  const navigate = (nextUrl: string, options?: { replace?: boolean }) => {
    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (currentFull !== nextUrl) {
      if (options?.replace) {
        window.history.replaceState({}, '', nextUrl);
      } else {
        window.history.pushState({}, '', nextUrl);
      }
      setRoute(parseRouteFromLocation());
    }
    if (!options?.replace) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  };

  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <div className="min-h-screen bg-slate-50 flex items-center justify-center">
            <div className="text-sm text-slate-500">Loading ExamDesk...</div>
          </div>
        }
      >
        {route.mode === 'trainee' ? (
          <TraineePortal
            initialExamId={route.examId}
            onNavigateUrl={navigate}
          />
        ) : route.mode === 'exam' ? (
          <StudentExamPortal
            examId={route.examId}
            onNavigateHome={() => navigate('/')}
          />
        ) : (
          <AdminDashboard
            user={user}
            authReady={authReady}
            onOpenExam={(id) => navigate(`/exam/${id}`)}
            onOpenTraineePortal={() => navigate('/trainee')}
            onNavigateUrl={navigate}
          />
        )}
      </Suspense>
    </ErrorBoundary>
  );
}
