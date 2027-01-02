import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  KeyRound,
  Layers,
  LogOut,
  Menu,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Shuffle,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import {
  AdminUnauthorizedError,
  bulkDeleteLocalExams,
  bulkDeleteLocalSessions,
  bulkDeleteLocalSubmissions,
  bulkSetLocalExamsPublished,
  claimLocalAdminPasscode,
  createExam,
  createLocalExam,
  createLocalTrainee,
  deleteExam,
  deleteLocalExam,
  deleteLocalSession,
  deleteLocalSubmission,
  deleteLocalTrainee,
  deleteSubmission,
  exportExamQuestionsFile,
  fetchNetworkInfo,
  forceSubmitLocalSession,
  formatDurationClock,
  formatDurationHuman,
  getEffectiveExamQuestionCount,
  getExamById,
  getLocalAdminStatus,
  getLocalExamById,
  getShareableExamUrl,
  listLocalExams,
  listLocalSessions,
  listLocalSubmissions,
  listLocalTrainees,
  listOwnerExams,
  listPublicLocalExams,
  listSubmissionsForExams,
  loginLocalAdminPasscode,
  logoutLocalAdmin,
  toggleExamPublished,
  updateExam,
  updateLocalExam,
} from '../lib/examService';
import {
  ExamDoc,
  ExamDraft,
  ExamSessionDoc,
  PublicExamSummary,
  SubmissionDoc,
  TraineeRecord,
} from '../types';
const ExamCreatorPanel = lazy(() =>
  import('./ExamCreatorPanel').then((m) => ({ default: m.ExamCreatorPanel }))
);
const ResultSummaryView = lazy(() =>
  import('./ResultSummaryView').then((m) => ({ default: m.ResultSummaryView }))
);

interface AdminDashboardProps {
  user: User | null;
  authReady: boolean;
  onOpenExam: (examId: string) => void;
  onOpenTraineePortal: () => void;
  onNavigateUrl: (url: string, options?: { replace?: boolean }) => void;
}

type AdminTab = 'exams' | 'create' | 'process' | 'results' | 'trainees';

function parseAdminLocation(): {
  wantsLogin: boolean;
  tab: AdminTab;
  categoryView: string | null;
  editExamId: string | null;
  resultsExamId: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      wantsLogin: false,
      tab: 'exams',
      categoryView: null,
      editExamId: null,
      resultsExamId: null,
    };
  }
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const hash = window.location.hash;
  const params = new URLSearchParams(window.location.search);

  if (pathname === '/admin' || pathname === '/admin/login' || /^#\/admin\/?$/.test(hash)) {
    return {
      wantsLogin: true,
      tab: 'exams',
      categoryView: null,
      editExamId: null,
      resultsExamId: null,
    };
  }
  if (pathname === '/admin/create') {
    return {
      wantsLogin: true,
      tab: 'create',
      categoryView: null,
      editExamId: params.get('edit'),
      resultsExamId: null,
    };
  }
  if (pathname === '/admin/process') {
    return {
      wantsLogin: true,
      tab: 'process',
      categoryView: null,
      editExamId: null,
      resultsExamId: null,
    };
  }
  if (pathname === '/admin/results') {
    return {
      wantsLogin: true,
      tab: 'results',
      categoryView: null,
      editExamId: null,
      resultsExamId: params.get('exam'),
    };
  }
  if (pathname === '/admin/trainees') {
    return {
      wantsLogin: true,
      tab: 'trainees',
      categoryView: null,
      editExamId: null,
      resultsExamId: null,
    };
  }
  if (pathname === '/admin/exams') {
    const rawCat = params.get('category');
    return {
      wantsLogin: true,
      tab: 'exams',
      categoryView: rawCat === 'all' ? '__ALL__' : rawCat || null,
      editExamId: null,
      resultsExamId: null,
    };
  }
  return {
    wantsLogin: false,
    tab: 'exams',
    categoryView: null,
    editExamId: null,
    resultsExamId: null,
  };
}

function buildAdminUrl(
  tab: AdminTab,
  opts?: { categoryView?: string | null; editId?: string | null; resultsExamId?: string | null }
): string {
  if (tab === 'exams') {
    const cat = opts?.categoryView;
    if (cat) {
      return `/admin/exams?category=${cat === '__ALL__' ? 'all' : encodeURIComponent(cat)}`;
    }
    return '/admin/exams';
  }
  if (tab === 'create') {
    if (opts?.editId) {
      return `/admin/create?edit=${encodeURIComponent(opts.editId)}`;
    }
    return '/admin/create';
  }
  if (tab === 'process') return '/admin/process';
  if (tab === 'results') {
    if (opts?.resultsExamId && opts.resultsExamId !== 'all') {
      return `/admin/results?exam=${encodeURIComponent(opts.resultsExamId)}`;
    }
    return '/admin/results';
  }
  if (tab === 'trainees') return '/admin/trainees';
  return '/admin/exams';
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ${diffMin % 60}m ago`;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  user,
  authReady,
  onOpenExam,
  onOpenTraineePortal,
  onNavigateUrl,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>(() => parseAdminLocation().tab);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Local No-Gmail Admin session (tab-scoped in sessionStorage, cleared on tab close or sign-out)
  const [localToken, setLocalToken] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem('examdesk_admin_token');
    } catch {
      return null;
    }
  });
  const [localAdminConfigured, setLocalAdminConfigured] = useState<boolean | null>(null);
  const [serverlessNoEnvPasscode, setServerlessNoEnvPasscode] = useState(false);
  const [serverlessNoPersistentStore, setServerlessNoPersistentStore] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adminIdInput, setAdminIdInput] = useState('admin');
  const [loggedInAdminId, setLoggedInAdminId] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem('examdesk_admin_id') || 'admin';
    } catch {
      return 'admin';
    }
  });
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [showAdminLoginPage, setShowAdminLoginPage] = useState<boolean>(
    () => parseAdminLocation().wantsLogin
  );
  const [passcodeBusy, setPasscodeBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingInGoogle, setSigningInGoogle] = useState(false);

  // LAN Wi-Fi network URLs detected by server
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const primaryLanBase = lanUrls[0] ?? null;

  const [exams, setExams] = useState<ExamDoc[]>([]);
  const [publicExams, setPublicExams] = useState<PublicExamSummary[]>([]);
  const [publicCategoryFilter, setPublicCategoryFilter] = useState<string>('all');
  const [publicModuleFilter, setPublicModuleFilter] = useState<string>('all');
  const [publicSearch, setPublicSearch] = useState('');
  const [togglingExamId, setTogglingExamId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ExamSessionDoc[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionDoc[]>([]);
  const [trainees, setTrainees] = useState<TraineeRecord[]>([]);
  const [traineeSearch, setTraineeSearch] = useState('');
  const [newTraineeName, setNewTraineeName] = useState('');
  const [newTraineeFather, setNewTraineeFather] = useState('');
  const [newTraineeEmail, setNewTraineeEmail] = useState('');
  const [newTraineeDesignation, setNewTraineeDesignation] = useState('MEO');
  const [newTraineeMobile, setNewTraineeMobile] = useState('');
  const [addingTrainee, setAddingTrainee] = useState(false);
  const [traineeFormError, setTraineeFormError] = useState<string | null>(null);
  const [copiedTraineeUrl, setCopiedTraineeUrl] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [clockTickMs, setClockTickMs] = useState<number>(() => Date.now());

  // Student quick jump input on landing screen
  const [directCodeInput, setDirectCodeInput] = useState('');

  // Exam list filters & UI states
  const [selectedCategoryView, setSelectedCategoryView] = useState<string | null>(
    () => parseAdminLocation().categoryView
  );
  const [examSortKey, setExamSortKey] = useState<
    'createdAt' | 'title' | 'questions' | 'timer' | 'status'
  >('createdAt');
  const [examSortDir, setExamSortDir] = useState<'asc' | 'desc'>('desc');
  const [examSearch, setExamSearch] = useState('');
  const [examCategoryFilter, setExamCategoryFilter] = useState<string>(() => {
    const cv = parseAdminLocation().categoryView;
    return cv && cv !== '__ALL__' ? cv : 'all';
  });
  const [examModuleFilter, setExamModuleFilter] = useState<string>('all');
  const [examStatusFilter, setExamStatusFilter] = useState<'all' | 'published' | 'paused'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteExamId, setConfirmDeleteExamId] = useState<string | null>(null);
  const [selectedExamIds, setSelectedExamIds] = useState<Set<string>>(new Set());
  const [confirmBulkDeleteExams, setConfirmBulkDeleteExams] = useState(false);
  const [bulkBusyExams, setBulkBusyExams] = useState(false);
  const [editingExam, setEditingExam] = useState<ExamDoc | null>(null);
  const [editorFocusSection, setEditorFocusSection] = useState<'settings' | 'questions'>('settings');
  const [loadingExamDetailId, setLoadingExamDetailId] = useState<string | null>(null);
  const [durationDrafts, setDurationDrafts] = useState<Record<string, string>>({});
  const [savingTimerId, setSavingTimerId] = useState<string | null>(null);
  const [serveDrafts, setServeDrafts] = useState<Record<string, string>>({});
  const [savingServeId, setSavingServeId] = useState<string | null>(null);
  const [togglingShuffleId, setTogglingShuffleId] = useState<string | null>(null);
  const [downloadingExamId, setDownloadingExamId] = useState<string | null>(null);

  // Exam Process monitor filters & actions
  const [processExamFilter, setProcessExamFilter] = useState<string>('all');
  const [processSearch, setProcessSearch] = useState('');
  const [confirmDeleteSessionKey, setConfirmDeleteSessionKey] = useState<string | null>(null);
  const [confirmForceSubmitKey, setConfirmForceSubmitKey] = useState<string | null>(null);
  const [busySessionKey, setBusySessionKey] = useState<string | null>(null);
  const [selectedSessionKeys, setSelectedSessionKeys] = useState<Set<string>>(new Set());
  const [confirmBulkDeleteSessions, setConfirmBulkDeleteSessions] = useState(false);
  const [bulkBusySessions, setBulkBusySessions] = useState(false);

  // Results filters & inspector
  const [resultsExamFilter, setResultsExamFilter] = useState<string>(
    () => parseAdminLocation().resultsExamId || 'all'
  );
  const [resultsSearch, setResultsSearch] = useState('');
  const [inspectingSubmission, setInspectingSubmission] = useState<SubmissionDoc | null>(null);
  const [inspectedExamOverride, setInspectedExamOverride] = useState<ExamDoc | null>(null);
  const [loadingInspectExam, setLoadingInspectExam] = useState(false);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [selectedSubmissionIds, setSelectedSubmissionIds] = useState<Set<string>>(new Set());
  const [confirmBulkDeleteSubs, setConfirmBulkDeleteSubs] = useState(false);
  const [bulkBusySubs, setBulkBusySubs] = useState(false);

  const isAuthenticated = Boolean(localToken || user);

  useEffect(() => {
    const isLocalhost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocalhost) {
      fetchNetworkInfo().then((info) => setLanUrls(info.lanUrls));
    }
    listPublicLocalExams().then(setPublicExams);
    getLocalAdminStatus()
      .then((status) => {
        setLocalAdminConfigured(status.configured);
        setServerlessNoEnvPasscode(Boolean(status.isServerless && !status.envOverride));
        setServerlessNoPersistentStore(
          Boolean(status.isServerless && status.persistentStore === false)
        );
      })
      .catch(() => setLocalAdminConfigured(true));
  }, []);

  const clearExpiredLocalSession = useCallback((message?: string) => {
    try {
      window.sessionStorage.removeItem('examdesk_admin_token');
      window.sessionStorage.removeItem('examdesk_admin_id');
    } catch {
      // ignore storage errors
    }
    setLocalToken(null);
    if (message) setAuthError(message);
  }, []);

  const refreshDashboard = useCallback(
    async (activeToken: string | null, firebaseUser: User | null, silent = false) => {
      if (!activeToken && !firebaseUser) return;
      if (!silent) {
        setLoadingData(true);
        setActionError(null);
      }
      try {
        const [localExams, cloudExams, localSessions, localSubs, localTrainees] =
          await Promise.all([
            activeToken ? listLocalExams(activeToken) : Promise.resolve([]),
            firebaseUser ? listOwnerExams(firebaseUser) : Promise.resolve([]),
            activeToken ? listLocalSessions(activeToken) : Promise.resolve([]),
            activeToken ? listLocalSubmissions(activeToken) : Promise.resolve([]),
            activeToken ? listLocalTrainees(activeToken) : Promise.resolve([]),
          ]);

        const examMap = new Map<string, ExamDoc>();
        for (const e of [...localExams, ...cloudExams]) {
          examMap.set(e.id, e);
        }
        const combinedExams = Array.from(examMap.values()).sort(
          (a, b) => b.createdAtMs - a.createdAtMs
        );
        setExams(combinedExams);
        setSessions(localSessions);
        setTrainees(localTrainees);

        const cloudSubs = firebaseUser
          ? await listSubmissionsForExams(cloudExams, firebaseUser)
          : [];
        const combinedSubs = [...localSubs, ...cloudSubs].sort(
          (a, b) => b.submittedAtMs - a.submittedAtMs
        );
        setSubmissions(combinedSubs);
        setClockTickMs(Date.now());
      } catch (err) {
        if (err instanceof AdminUnauthorizedError) {
          clearExpiredLocalSession(err.message);
        } else if (!silent) {
          setActionError(err instanceof Error ? err.message : 'Unable to refresh dashboard data.');
        }
      } finally {
        if (!silent) setLoadingData(false);
      }
    },
    [clearExpiredLocalSession]
  );

  useEffect(() => {
    if (!authReady) return;
    if (!localToken && !user) {
      setExams([]);
      setSessions([]);
      setSubmissions([]);
      setTrainees([]);
      return;
    }
    refreshDashboard(localToken, user);
  }, [authReady, localToken, user, refreshDashboard]);

  const navigateTab = useCallback(
    (
      nextTab: AdminTab,
      opts?: {
        categoryView?: string | null;
        editId?: string | null;
        resultsExamId?: string | null;
        keepEditing?: boolean;
        replace?: boolean;
      }
    ) => {
      if (!opts?.keepEditing) {
        setEditingExam(null);
      }
      if (opts?.categoryView !== undefined) {
        setSelectedCategoryView(opts.categoryView);
        setExamCategoryFilter(
          opts.categoryView && opts.categoryView !== '__ALL__' ? opts.categoryView : 'all'
        );
        setExamModuleFilter('all');
        setSelectedExamIds(new Set());
        setConfirmBulkDeleteExams(false);
      }
      if (opts?.resultsExamId !== undefined) {
        setResultsExamFilter(opts.resultsExamId || 'all');
      }
      setActiveTab(nextTab);
      onNavigateUrl(
        buildAdminUrl(nextTab, {
          categoryView:
            opts?.categoryView !== undefined ? opts.categoryView : selectedCategoryView,
          editId: opts?.editId,
          resultsExamId:
            opts?.resultsExamId !== undefined ? opts.resultsExamId : resultsExamFilter,
        }),
        { replace: opts?.replace }
      );
    },
    [onNavigateUrl, resultsExamFilter, selectedCategoryView]
  );

  // Sync admin state when browser Back / Forward is pressed
  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseAdminLocation();
      setShowAdminLoginPage(parsed.wantsLogin);
      setActiveTab(parsed.tab);
      setSelectedCategoryView(parsed.categoryView);
      setExamCategoryFilter(
        parsed.categoryView && parsed.categoryView !== '__ALL__' ? parsed.categoryView : 'all'
      );
      if (parsed.resultsExamId !== null) {
        setResultsExamFilter(parsed.resultsExamId);
      }
      if (parsed.tab !== 'create' || !parsed.editExamId) {
        setEditingExam(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  // Ensure authenticated Admin sessions always show an /admin/* URL instead of bare /
  useEffect(() => {
    if (!authReady || !isAuthenticated) return;
    const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
    if (pathname === '/' || pathname === '/admin' || pathname === '/admin/login') {
      onNavigateUrl(
        buildAdminUrl(activeTab, {
          categoryView: selectedCategoryView,
          editId: editingExam?.id ?? parseAdminLocation().editExamId,
          resultsExamId: resultsExamFilter,
        }),
        { replace: true }
      );
    }
  }, [
    authReady,
    isAuthenticated,
    activeTab,
    selectedCategoryView,
    editingExam?.id,
    resultsExamFilter,
    onNavigateUrl,
  ]);

  // Restore deep-linked ?edit=<examId> after refresh
  useEffect(() => {
    if (!isAuthenticated || activeTab !== 'create' || editingExam) return;
    const editId = parseAdminLocation().editExamId;
    if (!editId) return;
    const matched = exams.find((e) => e.id === editId);
    if (!matched) return;
    if ((matched.questions && matched.questions.length > 0) || !localToken || matched.ownerId !== 'local_host') {
      setEditingExam(matched);
      return;
    }
    void getLocalExamById(matched.id, localToken)
      .then((fullExam) => {
        setExams((prev) => prev.map((e) => (e.id === fullExam.id ? fullExam : e)));
        setEditingExam(fullExam);
      })
      .catch(() => {
        setEditingExam(matched);
      });
  }, [isAuthenticated, activeTab, editingExam, exams, localToken]);

  const traineePortalUrl = useMemo(() => {
    const isLocalhost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    const base = isLocalhost && primaryLanBase ? primaryLanBase : window.location.origin;
    return `${base.replace(/\/$/, '')}/trainee`;
  }, [primaryLanBase]);

  const copyTraineePortalUrl = async () => {
    try {
      await navigator.clipboard.writeText(traineePortalUrl);
      setCopiedTraineeUrl(true);
      window.setTimeout(() => setCopiedTraineeUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const filteredTrainees = useMemo(() => {
    const q = traineeSearch.trim().toLowerCase();
    if (!q) return trainees;
    return trainees.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.fatherName.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.mobile.includes(q) ||
        t.designation.toLowerCase().includes(q)
    );
  }, [trainees, traineeSearch]);

  const handleAddTrainee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localToken || addingTrainee) return;
    setTraineeFormError(null);
    setAddingTrainee(true);
    try {
      const created = await createLocalTrainee(
        {
          name: newTraineeName.trim(),
          fatherName: newTraineeFather.trim(),
          email: newTraineeEmail.trim(),
          designation: newTraineeDesignation.trim() || 'MEO',
          mobile: newTraineeMobile.trim(),
        },
        localToken
      );
      setTrainees((prev) => [...prev, created]);
      setNewTraineeName('');
      setNewTraineeFather('');
      setNewTraineeEmail('');
      setNewTraineeMobile('');
    } catch (err) {
      setTraineeFormError(err instanceof Error ? err.message : 'Unable to add trainee.');
    } finally {
      setAddingTrainee(false);
    }
  };

  const handleDeleteTrainee = async (t: TraineeRecord) => {
    if (!localToken || t.isSeeded) return;
    try {
      await deleteLocalTrainee(t.id, localToken);
      setTrainees((prev) => prev.filter((item) => item.id !== t.id));
    } catch (err) {
      setTraineeFormError(err instanceof Error ? err.message : 'Unable to delete trainee.');
    }
  };

  // Live auto-refresh Exam Process & Final Results every 5s when viewing Exam Process or Exams tab
  useEffect(() => {
    if (!localToken) return;
    if (activeTab !== 'process' && activeTab !== 'exams' && activeTab !== 'results') return;
    const pollMs = activeTab === 'process' ? 5000 : 12000;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void Promise.all([listLocalSessions(localToken), listLocalSubmissions(localToken)])
        .then(([liveSessions, liveSubs]) => {
          setSessions(liveSessions);
          setSubmissions((prev) => {
            const cloudOnly = prev.filter((s) => s.examOwnerId !== 'local_host');
            return [...liveSubs, ...cloudOnly].sort((a, b) => b.submittedAtMs - a.submittedAtMs);
          });
          setClockTickMs(Date.now());
        })
        .catch((err) => {
          if (err instanceof AdminUnauthorizedError) {
            clearExpiredLocalSession(err.message);
          }
        });
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [localToken, activeTab, clearExpiredLocalSession]);

  const handleLocalPasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const trimmedId = adminIdInput.trim();
    if (trimmedId.length < 2) {
      setAuthError('Please enter your Admin ID (at least 2 characters).');
      return;
    }

    const trimmedPass = passcodeInput.trim();
    if (trimmedPass.length < 4) {
      setAuthError('Please enter a passcode of at least 4 characters.');
      return;
    }

    if (localAdminConfigured === false && trimmedPass !== confirmPasscodeInput.trim()) {
      setAuthError('Passcodes do not match.');
      return;
    }

    setPasscodeBusy(true);
    try {
      const result =
        localAdminConfigured === false
          ? await claimLocalAdminPasscode(trimmedId, trimmedPass)
          : await loginLocalAdminPasscode(trimmedId, trimmedPass);
      try {
        window.sessionStorage.setItem('examdesk_admin_token', result.token);
        window.sessionStorage.setItem('examdesk_admin_id', result.adminId);
      } catch {
        // ignore storage errors
      }
      setLocalToken(result.token);
      setLoggedInAdminId(result.adminId);
      setLocalAdminConfigured(true);
      setActionError(null);
      setPasscodeInput('');
      setConfirmPasscodeInput('');
      setShowAdminLoginPage(false);
      onNavigateUrl(
        buildAdminUrl(activeTab, {
          categoryView: selectedCategoryView,
          editId: parseAdminLocation().editExamId,
          resultsExamId: resultsExamFilter,
        }),
        { replace: true }
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setPasscodeBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningInGoogle(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in failed. You can use the Local Admin Passcode instead.'
      );
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleSignOut = async () => {
    if (localToken) {
      await logoutLocalAdmin(localToken);
      try {
        window.sessionStorage.removeItem('examdesk_admin_token');
        window.sessionStorage.removeItem('examdesk_admin_id');
      } catch {
        // ignore storage errors
      }
      setLocalToken(null);
    }
    if (user) {
      await signOut(auth);
    }
    setActionError(null);
    setShowAdminLoginPage(false);
    setEditingExam(null);
    setSelectedCategoryView(null);
    setActiveTab('exams');
    onNavigateUrl('/');
    listPublicLocalExams().then(setPublicExams);
  };

  const handleSaveExam = async (
    draft: ExamDraft,
    existingExamId?: string
  ): Promise<ExamDoc> => {
    if (localToken) {
      if (existingExamId) {
        const updated = await updateLocalExam(existingExamId, draft, localToken);
        await refreshDashboard(localToken, user);
        return updated;
      }
      const created = await createLocalExam(draft, localToken);
      setExams((prev) => [created, ...prev]);
      return created;
    }

    if (!user) throw new Error('Please sign in first.');
    if (existingExamId) {
      await updateExam(existingExamId, draft);
      await refreshDashboard(localToken, user);
      const updated = (await listOwnerExams(user)).find((e) => e.id === existingExamId);
      if (updated) return updated;
      throw new Error('Exam updated but could not reload.');
    } else {
      const created = await createExam(draft, user);
      setExams((prev) => [created, ...prev]);
      return created;
    }
  };

  const handleOpenEditExam = async (
    exam: ExamDoc,
    focusSection: 'settings' | 'questions' = 'settings'
  ) => {
    setEditorFocusSection(focusSection);
    if ((exam.questions && exam.questions.length > 0) || !localToken || exam.ownerId !== 'local_host') {
      setEditingExam(exam);
      navigateTab('create', { editId: exam.id, keepEditing: true });
      return;
    }
    setActionError(null);
    setLoadingExamDetailId(exam.id);
    try {
      const fullExam = await getLocalExamById(exam.id, localToken);
      setExams((prev) => prev.map((e) => (e.id === fullExam.id ? fullExam : e)));
      setEditingExam(fullExam);
      navigateTab('create', { editId: fullExam.id, keepEditing: true });
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to load exam questions.');
      }
    } finally {
      setLoadingExamDetailId(null);
    }
  };

  const handleSaveExamDuration = async (exam: ExamDoc) => {
    const raw = durationDrafts[exam.id] ?? String(exam.durationMinutes);
    const parsed = Math.round(Number(raw));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 360) {
      setActionError('Timer must be between 1 and 360 minutes.');
      return;
    }
    setActionError(null);
    setSavingTimerId(exam.id);
    try {
      if (exam.ownerId === 'local_host' && localToken) {
        await updateLocalExam(exam.id, { durationMinutes: parsed }, localToken);
      } else {
        const full =
          exam.questions && exam.questions.length > 0
            ? exam
            : (await getExamById(exam.id)) ?? exam;
        await updateExam(exam.id, {
          title: full.title,
          category: full.category || 'Computer',
          subject: full.subject,
          description: full.description,
          durationMinutes: parsed,
          passingPercent: full.passingPercent,
          marksPerQuestion: full.marksPerQuestion,
          negativeMarking: full.negativeMarking,
          shuffleQuestions: full.shuffleQuestions,
          questionsToServe: full.questionsToServe ?? null,
          showResultBreakdown: full.showResultBreakdown,
          isPublished: full.isPublished,
          questions: full.questions,
        });
      }
      setExams((prev) =>
        prev.map((e) => (e.id === exam.id ? { ...e, durationMinutes: parsed } : e))
      );
      setDurationDrafts((prev) => {
        const next = { ...prev };
        delete next[exam.id];
        return next;
      });
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to update exam timer.');
      }
    } finally {
      setSavingTimerId(null);
    }
  };

  const handleToggleShuffle = async (exam: ExamDoc) => {
    const next = !exam.shuffleQuestions;
    setActionError(null);
    setTogglingShuffleId(exam.id);
    try {
      if (exam.ownerId === 'local_host' && localToken) {
        await updateLocalExam(exam.id, { shuffleQuestions: next }, localToken);
      } else {
        const full =
          exam.questions && exam.questions.length > 0
            ? exam
            : (await getExamById(exam.id)) ?? exam;
        await updateExam(exam.id, {
          title: full.title,
          category: full.category || 'Computer',
          subject: full.subject,
          description: full.description,
          durationMinutes: full.durationMinutes,
          passingPercent: full.passingPercent,
          marksPerQuestion: full.marksPerQuestion,
          negativeMarking: full.negativeMarking,
          shuffleQuestions: next,
          questionsToServe: full.questionsToServe ?? null,
          showResultBreakdown: full.showResultBreakdown,
          isPublished: full.isPublished,
          questions: full.questions,
        });
      }
      setExams((prev) =>
        prev.map((e) => (e.id === exam.id ? { ...e, shuffleQuestions: next } : e))
      );
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to update randomize setting.');
      }
    } finally {
      setTogglingShuffleId(null);
    }
  };

  const handleSaveExamServeCount = async (exam: ExamDoc) => {
    const raw = (serveDrafts[exam.id] ?? (exam.questionsToServe ? String(exam.questionsToServe) : '')).trim();
    const parsed = raw === '' ? null : Math.round(Number(raw));
    if (
      parsed !== null &&
      (!Number.isFinite(parsed) || parsed < 1 || parsed > exam.questionCount)
    ) {
      setActionError(`Serve count must be between 1 and ${exam.questionCount} (or blank for All).`);
      return;
    }
    const nextServeCount = parsed !== null && parsed < exam.questionCount ? parsed : null;
    const shouldAutoRandomize = nextServeCount !== null && !exam.shuffleQuestions;
    const nextShuffle = shouldAutoRandomize ? true : exam.shuffleQuestions;
    setActionError(null);
    setSavingServeId(exam.id);
    try {
      if (exam.ownerId === 'local_host' && localToken) {
        await updateLocalExam(
          exam.id,
          {
            questionsToServe: nextServeCount,
            ...(shouldAutoRandomize ? { shuffleQuestions: true } : {}),
          },
          localToken
        );
      }
      setExams((prev) =>
        prev.map((e) =>
          e.id === exam.id
            ? { ...e, questionsToServe: nextServeCount, shuffleQuestions: nextShuffle }
            : e
        )
      );
      setServeDrafts((prev) => {
        const next = { ...prev };
        delete next[exam.id];
        return next;
      });
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to update question limit.');
      }
    } finally {
      setSavingServeId(null);
    }
  };

  const handleDownloadExamQuestions = async (exam: ExamDoc) => {
    setActionError(null);
    setDownloadingExamId(exam.id);
    try {
      let fullExam = exam;
      if (!exam.questions || exam.questions.length === 0) {
        if (exam.ownerId === 'local_host' && localToken) {
          fullExam = await getLocalExamById(exam.id, localToken);
          setExams((prev) => prev.map((e) => (e.id === fullExam.id ? fullExam : e)));
        } else {
          const fetched = await getExamById(exam.id);
          if (fetched) fullExam = fetched;
        }
      }
      if (!fullExam.questions || fullExam.questions.length === 0) {
        throw new Error('No questions found in this exam to download.');
      }
      await exportExamQuestionsFile(fullExam);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to download exam questions.');
      }
    } finally {
      setDownloadingExamId(null);
    }
  };

  const handleInspectSubmission = async (sub: SubmissionDoc) => {
    setInspectingSubmission(sub);
    const cached = exams.find((e) => e.id === sub.examId);
    if (cached && cached.questions && cached.questions.length > 0) {
      setInspectedExamOverride(cached);
      return;
    }
    if (!localToken) {
      setInspectedExamOverride(cached ?? null);
      return;
    }
    setInspectedExamOverride(null);
    setLoadingInspectExam(true);
    try {
      const fullExam = await getLocalExamById(sub.examId, localToken);
      setInspectedExamOverride(fullExam);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to load exam answer key.');
      }
    } finally {
      setLoadingInspectExam(false);
    }
  };

  const handleTogglePublish = async (exam: ExamDoc) => {
    const next = !exam.isPublished;
    setActionError(null);
    setTogglingExamId(exam.id);
    try {
      if (exam.ownerId === 'local_host' && localToken) {
        await updateLocalExam(exam.id, { isPublished: next }, localToken);
      } else {
        await toggleExamPublished(exam.id, next);
      }
      setExams((prev) =>
        prev.map((e) => (e.id === exam.id ? { ...e, isPublished: next } : e))
      );
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to update exam status.');
      }
    } finally {
      setTogglingExamId(null);
    }
  };

  const handleBulkSetExamsPublished = async (isPublished: boolean) => {
    const targets = exams.filter((ex) => {
      if (!selectedExamIds.has(ex.id)) return false;
      return ex.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user);
    });
    if (targets.length === 0) return;

    setActionError(null);
    setBulkBusyExams(true);
    try {
      const localIds = targets.filter((e) => e.ownerId === 'local_host').map((e) => e.id);
      const cloudIds = targets.filter((e) => e.ownerId !== 'local_host').map((e) => e.id);

      if (localIds.length > 0 && localToken) {
        await bulkSetLocalExamsPublished(localIds, isPublished, localToken);
      }
      if (cloudIds.length > 0) {
        await Promise.all(cloudIds.map((id) => toggleExamPublished(id, isPublished)));
      }
      const targetSet = new Set(targets.map((e) => e.id));
      setExams((prev) =>
        prev.map((e) => (targetSet.has(e.id) ? { ...e, isPublished } : e))
      );
      setSelectedExamIds(new Set());
      setConfirmBulkDeleteExams(false);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Failed to update selected exam status.'
        );
      }
    } finally {
      setBulkBusyExams(false);
    }
  };

  const handleDeleteExam = async (exam: ExamDoc) => {
    setActionError(null);
    try {
      if (exam.ownerId === 'local_host' && localToken) {
        await deleteLocalExam(exam.id, localToken);
      } else {
        await deleteExam(exam.id);
      }
      setExams((prev) => prev.filter((e) => e.id !== exam.id));
      setSessions((prev) => prev.filter((s) => s.examId !== exam.id));
      setSelectedExamIds((prev) => {
        if (!prev.has(exam.id)) return prev;
        const next = new Set(prev);
        next.delete(exam.id);
        return next;
      });
      setConfirmDeleteExamId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete exam.');
    }
  };

  const handleBulkDeleteExams = async () => {
    const targets = exams.filter((ex) => {
      if (!selectedExamIds.has(ex.id)) return false;
      return ex.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user);
    });
    if (targets.length === 0) return;

    setActionError(null);
    setBulkBusyExams(true);
    try {
      const localIds = targets.filter((e) => e.ownerId === 'local_host').map((e) => e.id);
      const cloudIds = targets.filter((e) => e.ownerId !== 'local_host').map((e) => e.id);

      if (localIds.length > 0 && localToken) {
        await bulkDeleteLocalExams(localIds, localToken);
      }
      if (cloudIds.length > 0) {
        await Promise.all(cloudIds.map((id) => deleteExam(id)));
      }
      const deletedSet = new Set(targets.map((e) => e.id));
      setExams((prev) => prev.filter((e) => !deletedSet.has(e.id)));
      setSessions((prev) => prev.filter((s) => !deletedSet.has(s.examId)));
      setSelectedExamIds(new Set());
      setConfirmBulkDeleteExams(false);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to delete selected exams.');
      }
    } finally {
      setBulkBusyExams(false);
    }
  };

  const handleDeleteSubmission = async (sub: SubmissionDoc) => {
    setActionError(null);
    try {
      if (sub.examOwnerId === 'local_host' && localToken) {
        await deleteLocalSubmission(sub.id, localToken);
      } else {
        await deleteSubmission(sub.examId, sub.id);
      }
      setSubmissions((prev) => prev.filter((s) => s.id !== sub.id));
      setSelectedSubmissionIds((prev) => {
        if (!prev.has(sub.id)) return prev;
        const next = new Set(prev);
        next.delete(sub.id);
        return next;
      });
      setConfirmDeleteSubId(null);
      if (inspectingSubmission?.id === sub.id) {
        setInspectingSubmission(null);
      }
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to delete submission.');
      }
    }
  };

  const handleBulkDeleteSubmissions = async () => {
    const targets = submissions.filter((s) => selectedSubmissionIds.has(s.id));
    if (targets.length === 0) return;

    setActionError(null);
    setBulkBusySubs(true);
    try {
      const localIds = targets.filter((s) => s.examOwnerId === 'local_host').map((s) => s.id);
      const cloudSubs = targets.filter((s) => s.examOwnerId !== 'local_host');

      if (localIds.length > 0 && localToken) {
        await bulkDeleteLocalSubmissions(localIds, localToken);
      }
      if (cloudSubs.length > 0) {
        await Promise.all(cloudSubs.map((s) => deleteSubmission(s.examId, s.id)));
      }
      const deletedSet = new Set(targets.map((s) => s.id));
      setSubmissions((prev) => prev.filter((s) => !deletedSet.has(s.id)));
      if (inspectingSubmission && deletedSet.has(inspectingSubmission.id)) {
        setInspectingSubmission(null);
      }
      setSelectedSubmissionIds(new Set());
      setConfirmBulkDeleteSubs(false);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Failed to delete selected submissions.'
        );
      }
    } finally {
      setBulkBusySubs(false);
    }
  };

  const handleDeleteSession = async (session: ExamSessionDoc) => {
    if (!localToken) return;
    setActionError(null);
    setBusySessionKey(session.sessionKey);
    try {
      await deleteLocalSession(session.sessionKey, localToken);
      setSessions((prev) => prev.filter((s) => s.sessionKey !== session.sessionKey));
      setSelectedSessionKeys((prev) => {
        if (!prev.has(session.sessionKey)) return prev;
        const next = new Set(prev);
        next.delete(session.sessionKey);
        return next;
      });
      setConfirmDeleteSessionKey(null);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Failed to discard in-progress session.'
        );
      }
    } finally {
      setBusySessionKey(null);
    }
  };

  const handleBulkDeleteSessions = async () => {
    if (!localToken) return;
    const keys = sessions
      .filter((s) => selectedSessionKeys.has(s.sessionKey))
      .map((s) => s.sessionKey);
    if (keys.length === 0) return;

    setActionError(null);
    setBulkBusySessions(true);
    try {
      await bulkDeleteLocalSessions(keys, localToken);
      const deletedSet = new Set(keys);
      setSessions((prev) => prev.filter((s) => !deletedSet.has(s.sessionKey)));
      setSelectedSessionKeys(new Set());
      setConfirmBulkDeleteSessions(false);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Failed to delete selected sessions.'
        );
      }
    } finally {
      setBulkBusySessions(false);
    }
  };

  const handleForceSubmitSession = async (session: ExamSessionDoc) => {
    if (!localToken) return;
    setActionError(null);
    setBusySessionKey(session.sessionKey);
    try {
      const submission = await forceSubmitLocalSession(session.sessionKey, localToken);
      setSessions((prev) => prev.filter((s) => s.sessionKey !== session.sessionKey));
      setSubmissions((prev) => [submission, ...prev]);
      setConfirmForceSubmitKey(null);
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) {
        clearExpiredLocalSession(err.message);
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Failed to finalize & submit in-progress exam.'
        );
      }
    } finally {
      setBusySessionKey(null);
    }
  };

  const copyUrl = async (examId: string) => {
    try {
      await navigator.clipboard.writeText(getShareableExamUrl(examId, primaryLanBase));
      setCopiedId(examId);
      setTimeout(() => setCopiedId((curr) => (curr === examId ? null : curr)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const submissionCountByExam = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of submissions) {
      map.set(s.examId, (map.get(s.examId) ?? 0) + 1);
    }
    return map;
  }, [submissions]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>(['Computer']);
    for (const ex of exams) {
      const cat = (ex.category || 'Computer').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [exams]);

  const availableModules = useMemo(() => {
    const set = new Set<string>();
    for (const ex of exams) {
      const mod = (ex.subject || 'General Module').trim();
      if (mod) set.add(mod);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [exams]);

  const publicCategories = useMemo(() => {
    const set = new Set<string>();
    for (const ex of publicExams) {
      const cat = (ex.category || 'Computer').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [publicExams]);

  const publicModules = useMemo(() => {
    const set = new Set<string>();
    for (const ex of publicExams) {
      if (
        publicCategoryFilter !== 'all' &&
        (ex.category || 'Computer').trim() !== publicCategoryFilter
      ) {
        continue;
      }
      const mod = (ex.subject || 'General Module').trim();
      if (mod) set.add(mod);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [publicExams, publicCategoryFilter]);

  const filteredPublicExams = useMemo(() => {
    const q = publicSearch.trim().toLowerCase();
    return publicExams.filter((ex) => {
      if (
        publicCategoryFilter !== 'all' &&
        (ex.category || 'Computer').trim() !== publicCategoryFilter
      ) {
        return false;
      }
      if (
        publicModuleFilter !== 'all' &&
        (ex.subject || 'General Module').trim() !== publicModuleFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        ex.title.toLowerCase().includes(q) ||
        (ex.category || 'Computer').toLowerCase().includes(q) ||
        (ex.subject || '').toLowerCase().includes(q) ||
        ex.id.toLowerCase().includes(q)
      );
    });
  }, [publicExams, publicCategoryFilter, publicModuleFilter, publicSearch]);

  const filteredExams = useMemo(() => {
    const list = exams.filter((ex) => {
      if (examStatusFilter === 'published' && !ex.isPublished) return false;
      if (examStatusFilter === 'paused' && ex.isPublished) return false;
      const activeCat =
        selectedCategoryView && selectedCategoryView !== '__ALL__'
          ? selectedCategoryView
          : examCategoryFilter;
      if (activeCat !== 'all' && (ex.category || 'Computer').trim() !== activeCat) {
        return false;
      }
      if (
        examModuleFilter !== 'all' &&
        (ex.subject || 'General Module').trim() !== examModuleFilter
      ) {
        return false;
      }
      if (!examSearch.trim()) return true;
      const needle = examSearch.toLowerCase();
      return (
        ex.title.toLowerCase().includes(needle) ||
        (ex.category || 'Computer').toLowerCase().includes(needle) ||
        ex.subject.toLowerCase().includes(needle) ||
        ex.id.toLowerCase().includes(needle)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      let cmp = 0;
      if (examSortKey === 'title') {
        cmp = a.title.localeCompare(b.title);
      } else if (examSortKey === 'questions') {
        cmp = a.questionCount - b.questionCount;
      } else if (examSortKey === 'timer') {
        cmp = a.durationMinutes - b.durationMinutes;
      } else if (examSortKey === 'status') {
        cmp = Number(a.isPublished) - Number(b.isPublished);
      } else {
        cmp = a.createdAtMs - b.createdAtMs;
      }
      return examSortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [
    exams,
    selectedCategoryView,
    examSearch,
    examCategoryFilter,
    examModuleFilter,
    examStatusFilter,
    examSortKey,
    examSortDir,
  ]);

  const toggleExamSort = (key: 'createdAt' | 'title' | 'questions' | 'timer' | 'status') => {
    if (examSortKey === key) {
      setExamSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setExamSortKey(key);
      setExamSortDir(key === 'title' ? 'asc' : 'desc');
    }
  };

  const sessionCountByExam = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sessions) {
      map.set(s.examId, (map.get(s.examId) ?? 0) + 1);
    }
    return map;
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (processExamFilter !== 'all' && s.examId !== processExamFilter) return false;
      if (!processSearch.trim()) return true;
      const needle = processSearch.toLowerCase();
      return (
        s.studentName.toLowerCase().includes(needle) ||
        s.studentRollNo.toLowerCase().includes(needle) ||
        s.examTitle.toLowerCase().includes(needle)
      );
    });
  }, [sessions, processExamFilter, processSearch]);

  const filteredSubmissions = useMemo(() => {
    return submissions.filter((s) => {
      if (resultsExamFilter !== 'all' && s.examId !== resultsExamFilter) return false;
      if (!resultsSearch.trim()) return true;
      const needle = resultsSearch.toLowerCase();
      return (
        s.studentName.toLowerCase().includes(needle) ||
        s.studentRollNo.toLowerCase().includes(needle) ||
        s.examTitle.toLowerCase().includes(needle)
      );
    });
  }, [submissions, resultsExamFilter, resultsSearch]);

  const kpis = useMemo(() => {
    const publishedCount = exams.filter((e) => e.isPublished).length;
    const avgPct =
      submissions.length > 0
        ? (
            submissions.reduce((sum, s) => sum + s.percentage, 0) /
            submissions.length
          ).toFixed(1)
        : '0.0';
    const passRate =
      submissions.length > 0
        ? Math.round(
            (submissions.filter((s) => s.passed).length / submissions.length) * 100
          )
        : 0;
    return {
      totalExams: exams.length,
      publishedCount,
      totalSubmissions: submissions.length,
      avgPct,
      passRate,
    };
  }, [exams, submissions]);

  const exportResultsCsv = () => {
    if (filteredSubmissions.length === 0) return;
    const headers = [
      'Student Name',
      'Roll No',
      'Exam Title',
      'Score',
      'Max Score',
      'Percentage',
      'Status',
      'Correct',
      'Wrong',
      'Skipped',
      'Time Taken (sec)',
      'Submitted At',
    ];
    const escapeCell = (val: string | number | boolean) =>
      `"${String(val).replace(/"/g, '""')}"`;

    const rows = filteredSubmissions.map((s) =>
      [
        s.studentName,
        s.studentRollNo,
        s.examTitle,
        s.score,
        s.maxScore,
        `${s.percentage}%`,
        s.passed ? 'Pass' : 'Fail',
        s.correctCount,
        s.wrongCount,
        s.skippedCount,
        s.timeTakenSeconds,
        new Date(s.submittedAtMs).toISOString(),
      ]
        .map(escapeCell)
        .join(',')
    );

    const csv = [headers.map(escapeCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `examdesk-results-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Unauthenticated Views: Dedicated Admin Login Page OR Clean Student Home Portal
  if (!isAuthenticated) {
    const openAdminLogin = () => {
      setAuthError(null);
      setShowAdminLoginPage(true);
      onNavigateUrl('/admin/login');
    };

    if (showAdminLoginPage) {
      return (
        <div className="min-h-screen w-full overflow-x-hidden bg-slate-100 flex flex-col">
          <header className="bg-[#064E4B] text-white sticky top-0 z-30 border-b border-white/10">
            <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0">
                  <span className="text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap block leading-none">
                    ExamDesk CBT
                  </span>
                  <span className="text-[11px] text-teal-100/85 hidden sm:block mt-0.5">
                    Admin Control Portal
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setShowAdminLoginPage(false);
                  onNavigateUrl('/');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#064E4B] bg-white hover:bg-teal-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Home
              </button>
            </div>
          </header>

          <main className="flex-1 flex items-center justify-center px-4 py-10 sm:py-16">
            <div className="w-full max-w-md bg-white text-slate-900 border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xl">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-teal-50 text-[#064E4B] text-xs font-semibold">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>Admin Control Panel</span>
                </div>
                <span className="text-[11px] font-medium text-slate-400">Authorized Access</span>
              </div>

              <h1 className="text-2xl font-bold text-slate-900">
                {localAdminConfigured === false
                  ? 'Create Admin ID & Passcode'
                  : 'Admin Login'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1.5 leading-relaxed">
                {localAdminConfigured === false
                  ? 'Set your Admin ID and Passcode to manage exam modules, active status, and results.'
                  : 'Enter your Admin ID and Passcode to manage exams and view live results.'}
              </p>

              {serverlessNoEnvPasscode && (
                <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
                  Add <code className="font-mono font-semibold">ADMIN_ID</code> and{' '}
                  <code className="font-mono font-semibold">ADMIN_PASSCODE</code> in Vercel
                  Environment Variables so admin login persists across deployments.
                </p>
              )}

              <form onSubmit={handleLocalPasscodeSubmit} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Admin ID
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={64}
                    autoFocus
                    autoComplete="username"
                    placeholder="e.g. admin"
                    value={adminIdInput}
                    onChange={(e) => setAdminIdInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-slate-50/60 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {localAdminConfigured === false ? 'Create Passcode' : 'Admin Passcode'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPasscode ? 'text' : 'password'}
                      required
                      minLength={4}
                      maxLength={64}
                      autoComplete={
                        localAdminConfigured === false ? 'new-password' : 'current-password'
                      }
                      placeholder="Enter passcode..."
                      value={passcodeInput}
                      onChange={(e) => setPasscodeInput(e.target.value)}
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-xl bg-slate-50/60 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((prev) => !prev)}
                      aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPasscode ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {localAdminConfigured === false && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Confirm Passcode
                    </label>
                    <input
                      type={showPasscode ? 'text' : 'password'}
                      required
                      minLength={4}
                      maxLength={64}
                      autoComplete="new-password"
                      placeholder="Re-enter passcode..."
                      value={confirmPasscodeInput}
                      onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-slate-50/60 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                  </div>
                )}

                {authError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={passcodeBusy}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                >
                  {passcodeBusy
                    ? 'Signing in...'
                    : localAdminConfigured === false
                    ? 'Save ID & Open Admin Panel'
                    : 'Sign In to Admin Panel'}
                </button>
              </form>

              <div className="mt-4 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={signingInGoogle}
                  onClick={handleGoogleSignIn}
                  className="w-full px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  {signingInGoogle ? 'Signing in...' : 'Optional: Sign in with Google (Cloud Sync)'}
                </button>
              </div>
            </div>
          </main>
        </div>
      );
    }

    const handleJumpToExam = (e: React.FormEvent) => {
      e.preventDefault();
      const raw = directCodeInput.trim();
      if (!raw) return;
      const queryMatch = raw.match(/[?&]exam=([a-zA-Z0-9_-]+)/);
      const pathMatch = raw.match(/\/exam\/([a-zA-Z0-9_-]+)/);
      const extractedId = queryMatch ? queryMatch[1] : pathMatch ? pathMatch[1] : raw;
      onOpenExam(extractedId);
    };

    return (
      <div className="min-h-screen w-full overflow-x-hidden bg-slate-100 flex flex-col">
        {/* Top Navigation */}
        <header className="bg-[#064E4B] text-white sticky top-0 z-30 border-b border-white/10">
          <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <span className="text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap block leading-none">
                  ExamDesk CBT
                </span>
                <span className="text-[11px] text-teal-100/85 hidden sm:block mt-0.5">
                  Online Objective Assessment Portal
                </span>
              </div>
            </div>

            <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-teal-100">
              <a href="#exam-catalog" className="hover:text-white transition-colors whitespace-nowrap">
                All Modules ({publicExams.length})
              </a>
              <button
                type="button"
                onClick={onOpenTraineePortal}
                className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                Trainee Portal
              </button>
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenTraineePortal}
                className="px-3 py-2 text-xs font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                Trainee Login
              </button>
              <button
                type="button"
                onClick={openAdminLogin}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#064E4B] bg-white hover:bg-teal-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Admin Login
              </button>
            </div>
          </div>
        </header>

        {/* Clean Student-Focused Hero Section (No Admin Form Clutter) */}
        <section className="bg-gradient-to-br from-[#064E4B] via-[#075E5A] to-[#0A3A38] text-white border-b border-teal-900/40">
          <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 min-w-0 space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-xs font-medium text-teal-50">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>{publicExams.length} Active Computer CBT Modules Live</span>
                </div>

                <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
                  Computer &amp; Office Skills Objective Examination Portal
                </h1>

                <p className="text-sm sm:text-base text-teal-100/90 max-w-2xl leading-relaxed">
                  Registered trainees can sign in with their Email or Mobile Number to track progress and resume exams anytime, or select any active Computer exam module below.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onOpenTraineePortal}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-bold text-[#064E4B] bg-white hover:bg-teal-50 rounded-xl shadow-sm transition-colors cursor-pointer"
                  >
                    <Users className="w-4 h-4" />
                    Registered Trainee Login
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <a
                    href="#exam-catalog"
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-xl transition-colors"
                  >
                    Browse All Exams
                  </a>
                </div>

                <form
                  onSubmit={handleJumpToExam}
                  className="pt-2 max-w-xl"
                >
                  <label className="block text-xs font-medium text-teal-100 mb-1.5">
                    Quick Join via Exam ID or Direct Link
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Paste Exam ID (e.g. computer-objective-part-1) or URL..."
                      value={directCodeInput}
                      onChange={(e) => setDirectCodeInput(e.target.value)}
                      className="min-w-0 flex-1 px-3.5 py-2.5 text-xs sm:text-sm font-mono rounded-xl bg-white/95 text-slate-900 placeholder:text-slate-400 border border-white/40 focus:outline-none focus:ring-2 focus:ring-white/60"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Open
                    </button>
                  </div>
                </form>
              </div>

              {/* Right Quick Highlights Card */}
              <div className="lg:col-span-5 min-w-0 w-full">
                <div className="bg-white/10 backdrop-blur border border-white/20 rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-teal-100">
                    Examination Highlights
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white/10 border border-white/15 rounded-xl p-3.5">
                      <div className="text-2xl font-bold font-mono tabular-nums">
                        {publicExams.length}
                      </div>
                      <div className="text-xs text-teal-100/85 mt-0.5">Computer Modules</div>
                    </div>
                    <div className="bg-white/10 border border-white/15 rounded-xl p-3.5">
                      <div className="text-2xl font-bold">Auto-Save</div>
                      <div className="text-xs text-teal-100/85 mt-0.5">Resume Anytime</div>
                    </div>
                    <div className="bg-white/10 border border-white/15 rounded-xl p-3.5">
                      <div className="text-2xl font-bold">Instant</div>
                      <div className="text-xs text-teal-100/85 mt-0.5">Result &amp; Review</div>
                    </div>
                    <div className="bg-white/10 border border-white/15 rounded-xl p-3.5">
                      <div className="text-2xl font-bold">Timed</div>
                      <div className="text-xs text-teal-100/85 mt-0.5">Auto-Submit CBT</div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-white/15 flex items-center justify-between gap-3 text-xs text-teal-100">
                    <span className="truncate font-mono">{traineePortalUrl}</span>
                    <button
                      type="button"
                      onClick={copyTraineePortalUrl}
                      className="px-2.5 py-1 rounded-md bg-white/15 hover:bg-white/25 text-white font-semibold shrink-0 cursor-pointer"
                    >
                      {copiedTraineeUrl ? 'Copied' : 'Copy Portal'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Full-Width Responsive Active Exams Catalog */}
        <main
          id="exam-catalog"
          className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-5">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Available Question Modules
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                Browse exams by category or select any active module below to begin immediately.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 w-full md:w-auto">
              <div className="relative sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search exams..."
                  value={publicSearch}
                  onChange={(e) => setPublicSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                />
              </div>
              {publicModules.length > 1 && (
                <select
                  value={publicModuleFilter}
                  onChange={(e) => setPublicModuleFilter(e.target.value)}
                  className="sm:w-64 px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                >
                  <option value="all">All Modules ({publicExams.length})</option>
                  {publicModules.map((mod) => (
                    <option key={mod} value={mod}>
                      {mod}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {publicCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mb-6">
              <button
                type="button"
                onClick={() => {
                  setPublicCategoryFilter('all');
                  setPublicModuleFilter('all');
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-colors cursor-pointer ${
                  publicCategoryFilter === 'all'
                    ? 'bg-[#064E4B] text-white border-[#064E4B]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                All Categories ({publicExams.length})
              </button>
              {publicCategories.map((cat) => {
                const count = publicExams.filter(
                  (e) => (e.category || 'Computer').trim() === cat
                ).length;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setPublicCategoryFilter(cat);
                      setPublicModuleFilter('all');
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-colors cursor-pointer ${
                      publicCategoryFilter === cat
                        ? 'bg-[#064E4B] text-white border-[#064E4B]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {filteredPublicExams.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-sm text-slate-500">
              No active exams match your search.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredPublicExams.map((exam) => (
                <div
                  key={exam.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs hover:shadow-md hover:border-teal-300 transition-all flex flex-col justify-between min-w-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wide shrink-0">
                          {exam.category || 'Computer'}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-teal-50 text-[#064E4B] text-[11px] font-semibold max-w-full truncate">
                          <Layers className="w-3 h-3 shrink-0" />
                          <span className="truncate">{exam.subject || 'General Module'}</span>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyUrl(exam.id)}
                        title="Copy direct exam link"
                        className="p-1.5 text-slate-400 hover:text-[#064E4B] hover:bg-teal-50 rounded-lg transition-colors cursor-pointer shrink-0"
                      >
                        {copiedId === exam.id ? (
                          <Check className="w-4 h-4 text-emerald-700" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    <h3 className="text-base font-bold text-slate-900 leading-snug line-clamp-2">
                      {exam.title}
                    </h3>

                    {exam.description && (
                      <p className="mt-2 text-xs text-slate-500 leading-relaxed line-clamp-2">
                        {exam.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 font-medium">
                        {getEffectiveExamQuestionCount(exam)} MCQs
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 font-medium">
                        {exam.durationMinutes} min
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 font-medium">
                        Pass {exam.passingPercent}%
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenExam(exam.id)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-xl transition-colors cursor-pointer"
                    >
                      Start Exam
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      </div>
    );
  }

  const inspectedExam = inspectingSubmission
    ? inspectedExamOverride && inspectedExamOverride.id === inspectingSubmission.examId
      ? inspectedExamOverride
      : exams.find((e) => e.id === inspectingSubmission.examId) ?? null
    : null;

  const breadcrumbLabel =
    activeTab === 'exams'
      ? 'Module Exams'
      : activeTab === 'create'
      ? editingExam
        ? `Edit · ${editingExam.title}`
        : 'Create Exam (PDF / Excel)'
      : activeTab === 'process'
      ? 'Exam Process (Live Saved)'
      : activeTab === 'trainees'
      ? 'Registered Trainees (MEO)'
      : 'Student Results (Final)';

  return (
    <div className="h-screen w-full overflow-hidden bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (Fixed Top Brand + Scrollable Nav + Fixed Bottom Logout Footer) */}
      <aside className="hidden lg:flex lg:flex-col w-64 h-full bg-white border-r border-slate-200 shrink-0">
        <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-200 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#064E4B] text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <span className="text-base font-bold tracking-tight text-[#064E4B] block leading-none">
              ExamDesk
            </span>
            <span className="text-[10px] font-medium text-slate-400">Admin Panel</span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-1">
          <button
            type="button"
            onClick={() => navigateTab('exams', { categoryView: null })}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
              activeTab === 'exams'
                ? 'bg-teal-50 text-[#064E4B]'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>All Exams</span>
            <span className="ml-auto font-mono text-xs tabular-nums text-slate-400">
              {exams.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('create')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
              activeTab === 'create'
                ? 'bg-teal-50 text-[#064E4B]'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <FilePlus2 className="w-4 h-4 shrink-0" />
            <span>Create (PDF / Excel)</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('process')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
              activeTab === 'process'
                ? 'bg-teal-50 text-[#064E4B]'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Activity className="w-4 h-4 shrink-0" />
            <span>Exam Process</span>
            <span
              className={`ml-auto font-mono text-xs tabular-nums ${
                sessions.length > 0
                  ? 'px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold'
                  : 'text-slate-400'
              }`}
            >
              {sessions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('results', { resultsExamId: 'all' })}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
              activeTab === 'results'
                ? 'bg-teal-50 text-[#064E4B]'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span>Student Results</span>
            <span className="ml-auto font-mono text-xs tabular-nums text-slate-400">
              {submissions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('trainees')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
              activeTab === 'trainees'
                ? 'bg-teal-50 text-[#064E4B]'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Trainees</span>
            <span className="ml-auto font-mono text-xs tabular-nums text-slate-400">
              {trainees.length}
            </span>
          </button>
        </nav>

        <div className="p-4 border-t border-slate-200 bg-slate-50/80 shrink-0">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-8 h-8 rounded-full bg-teal-100 text-[#064E4B] flex items-center justify-center text-xs font-bold uppercase shrink-0">
              {(user?.displayName || loggedInAdminId || 'A').slice(0, 2)}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {user?.displayName || `Admin ID: ${loggedInAdminId}`}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {user?.email || 'Secure Local Session'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col z-10 border-r border-slate-200">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-lg font-bold text-[#064E4B]">ExamDesk</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {(
                [
                  { id: 'exams', label: 'Module Exams', icon: FileText, badge: exams.length },
                  { id: 'create', label: 'Create (PDF / Excel)', icon: FilePlus2, badge: null },
                  { id: 'process', label: 'Exam Process', icon: Activity, badge: sessions.length },
                  { id: 'results', label: 'Student Results', icon: BarChart3, badge: submissions.length },
                  { id: 'trainees', label: 'Trainees', icon: Users, badge: trainees.length },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigateTab(item.id, item.id === 'exams' ? { categoryView: null } : undefined);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                      activeTab === item.id
                        ? 'bg-teal-50 text-[#064E4B]'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                    {item.badge !== null && (
                      <span className="ml-auto font-mono text-xs tabular-nums text-slate-400">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Viewport (Fixed Header + Independently Scrollable Body) */}
      <div className="flex-1 flex flex-col h-full min-w-0 w-full overflow-hidden">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-3 shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline">Admin</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {breadcrumbLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {localToken && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-medium">
                <ShieldCheck className="w-3.5 h-3.5 text-[#064E4B]" />
                {loggedInAdminId}
              </span>
            )}
            <button
              type="button"
              onClick={() => refreshDashboard(localToken, user)}
              disabled={loadingData}
              title="Refresh data"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`}
              />
            </button>
            {activeTab !== 'create' && (
              <button
                type="button"
                onClick={() => navigateTab('create')}
                className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FilePlus2 className="w-4 h-4" />
                <span className="hidden sm:inline">New Exam (PDF / Excel)</span>
                <span className="sm:hidden">New Exam</span>
              </button>
            )}
          </div>
        </header>

        {/* Mobile / Tablet Quick Tab Strip */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {(
            [
              { id: 'exams', label: `Exams (${exams.length})` },
              { id: 'create', label: 'Create' },
              { id: 'process', label: `Process (${sessions.length})` },
              { id: 'results', label: `Results (${submissions.length})` },
              { id: 'trainees', label: `Trainees (${trainees.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => navigateTab(t.id, t.id === 'exams' ? { categoryView: null } : undefined)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#064E4B] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 min-w-0">
          <div className="max-w-7xl w-full mx-auto">
          {actionError && (
            <div className="mb-5 bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="p-1 text-red-600 hover:text-red-900 rounded cursor-pointer shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {serverlessNoPersistentStore && (activeTab === 'process' || activeTab === 'results') && (
            <div className="mb-5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-4 py-3 text-xs leading-relaxed">
              <strong>Vercel Storage Notice:</strong> Without Upstash Redis / Vercel KV connected, live Exam Process sessions and Student Results are stored in temporary serverless <code className="font-mono">/tmp</code> memory and may not sync across different server instances. Connect free Upstash Redis in Vercel Storage (sets <code className="font-mono">KV_REST_API_URL</code> &amp; <code className="font-mono">KV_REST_API_TOKEN</code>) for permanent multi-device Exam Process &amp; Results.
            </div>
          )}

          {/* TAB 1: ALL EXAMS */}
          {activeTab === 'exams' && (
            <div className="space-y-6">
              {primaryLanBase && (
                <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-700 min-w-0">
                    <Wifi className="w-4 h-4 text-[#064E4B] shrink-0" />
                    <span className="font-semibold text-slate-900">Same Wi-Fi / LAN Host:</span>
                    <code className="font-mono text-[#064E4B] truncate">{primaryLanBase}</code>
                  </div>
                  <span className="text-slate-500">
                    Copy URL uses this LAN address automatically when opened from localhost
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setExamStatusFilter('all');
                    navigateTab('exams', { categoryView: '__ALL__' });
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-teal-300 rounded-xl p-4 sm:p-5 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-medium text-slate-500">Total Exams</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {kpis.totalExams}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    <span className="text-emerald-700 font-semibold">{kpis.publishedCount} Active</span>
                    {' · '}
                    <span className="text-amber-700 font-semibold">
                      {kpis.totalExams - kpis.publishedCount} Deactive
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTab('process')}
                  className="text-left bg-white border border-slate-200 hover:border-amber-300 rounded-xl p-4 sm:p-5 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-medium text-slate-500 flex items-center justify-between">
                    <span>In Process (Live)</span>
                    <Activity className="w-3.5 h-3.5 text-amber-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                    {sessions.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">Live student sessions</div>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTab('results', { resultsExamId: 'all' })}
                  className="text-left bg-white border border-slate-200 hover:border-teal-300 rounded-xl p-4 sm:p-5 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-medium text-slate-500">Final Results</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {kpis.totalSubmissions}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">Submitted answers</div>
                </button>
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                  <div className="text-xs font-medium text-slate-500">Average Score</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {kpis.avgPct}%
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {kpis.passRate}% pass rate
                  </div>
                </div>
              </div>

              {selectedCategoryView === null ? (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        Exam Categories ({availableCategories.length})
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                        Click a category card below to open its interactive Exam Table (Timer, Randomize, Add/Remove Questions, Download Excel, Active/Deactive).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTab('exams', { categoryView: '__ALL__' })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#064E4B] bg-white border border-slate-300 hover:border-[#064E4B] hover:bg-teal-50/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
                    >
                      View All Exams Table ({exams.length})
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {loadingData && exams.length === 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {[1, 2].map((n) => (
                        <div key={n} className="h-44 bg-white border border-slate-200 rounded-2xl animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                      {availableCategories.map((cat) => {
                        const catExams = exams.filter(
                          (e) => (e.category || 'Computer').trim() === cat
                        );
                        const activeCount = catExams.filter((e) => e.isPublished).length;
                        const pausedCount = catExams.length - activeCount;
                        const totalQs = catExams.reduce(
                          (sum, e) => sum + (e.questionCount || 0),
                          0
                        );
                        const totalAttempts = catExams.reduce(
                          (sum, e) => sum + (submissionCountByExam.get(e.id) ?? 0),
                          0
                        );

                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => navigateTab('exams', { categoryView: cat })}
                            className="text-left bg-white border border-slate-200 hover:border-[#064E4B] hover:shadow-md rounded-2xl p-5 sm:p-6 transition-all cursor-pointer flex flex-col justify-between gap-4 group"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 mb-4">
                                <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 text-[#064E4B] flex items-center justify-center group-hover:bg-[#064E4B] group-hover:text-white transition-colors">
                                  <Layers className="w-5 h-5" />
                                </div>
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    {activeCount} Active
                                  </span>
                                  {pausedCount > 0 && (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                      {pausedCount} Deactive
                                    </span>
                                  )}
                                </div>
                              </div>

                              <h3 className="text-xl font-bold text-slate-900">{cat}</h3>
                              <p className="text-xs text-slate-500 mt-1">
                                Manage all {cat} objective exam modules, timers, shuffle settings, and question banks.
                              </p>
                            </div>

                            <div className="space-y-3 pt-3 border-t border-slate-100">
                              <div className="grid grid-cols-3 gap-2 text-center">
                                <div className="bg-slate-50 rounded-lg py-2 px-1">
                                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                                    {catExams.length}
                                  </div>
                                  <div className="text-[10px] text-slate-500">Exams</div>
                                </div>
                                <div className="bg-slate-50 rounded-lg py-2 px-1">
                                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                                    {totalQs}
                                  </div>
                                  <div className="text-[10px] text-slate-500">Questions</div>
                                </div>
                                <div className="bg-slate-50 rounded-lg py-2 px-1">
                                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                                    {totalAttempts}
                                  </div>
                                  <div className="text-[10px] text-slate-500">Attempts</div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between text-xs font-semibold text-[#064E4B]">
                                <span>Open {cat} Exam Table</span>
                                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 sm:px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigateTab('exams', { categoryView: null })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      All Categories
                    </button>
                    <div>
                      <h2 className="text-sm sm:text-base font-bold text-slate-900">
                        {selectedCategoryView === '__ALL__'
                          ? 'All Categories'
                          : selectedCategoryView}{' '}
                        · Exam Table ({filteredExams.length})
                      </h2>
                    </div>
                  </div>
                </div>

                <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
                    <div className="relative flex-1 max-w-sm">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Search exams by title, module, or ID..."
                        value={examSearch}
                        onChange={(e) => setExamSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                      />
                    </div>

                    {selectedCategoryView === '__ALL__' && (
                      <select
                        value={examCategoryFilter}
                        onChange={(e) => setExamCategoryFilter(e.target.value)}
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                      >
                        <option value="all">All Categories ({exams.length})</option>
                        {availableCategories.map((cat) => {
                          const count = exams.filter(
                            (e) => (e.category || 'Computer').trim() === cat
                          ).length;
                          return (
                            <option key={cat} value={cat}>
                              {cat} ({count})
                            </option>
                          );
                        })}
                      </select>
                    )}

                    {availableModules.length > 0 && (
                      <select
                        value={examModuleFilter}
                        onChange={(e) => setExamModuleFilter(e.target.value)}
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                      >
                        <option value="all">All Modules</option>
                        {availableModules.map((mod) => (
                          <option key={mod} value={mod}>
                            {mod}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'published', label: 'Active' },
                        { id: 'paused', label: 'Deactive' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setExamStatusFilter(f.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          examStatusFilter === f.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredExams.length > 0 && (
                  <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <label className="inline-flex items-center gap-2 text-slate-700 font-medium cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={
                          filteredExams.filter((ex) =>
                            ex.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user)
                          ).length > 0 &&
                          filteredExams
                            .filter((ex) =>
                              ex.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user)
                            )
                            .every((ex) => selectedExamIds.has(ex.id))
                        }
                        onChange={(e) => {
                          const manageableIds = filteredExams
                            .filter((ex) =>
                              ex.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user)
                            )
                            .map((ex) => ex.id);
                          setConfirmBulkDeleteExams(false);
                          setSelectedExamIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) {
                              for (const id of manageableIds) next.add(id);
                            } else {
                              for (const id of manageableIds) next.delete(id);
                            }
                            return next;
                          });
                        }}
                        className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] cursor-pointer"
                      />
                      <span>Select All ({filteredExams.length})</span>
                    </label>

                    {selectedExamIds.size > 0 && (
                      <div className="inline-flex items-center gap-2">
                        <span className="font-semibold text-slate-700">
                          {selectedExamIds.size} selected
                        </span>
                        {confirmBulkDeleteExams ? (
                          <div className="inline-flex items-center gap-2 bg-red-50 border border-red-200 rounded-md px-2.5 py-1">
                            <button
                              type="button"
                              disabled={bulkBusyExams}
                              onClick={handleBulkDeleteExams}
                              className="font-semibold text-red-700 hover:underline cursor-pointer"
                            >
                              {bulkBusyExams
                                ? 'Deleting...'
                                : `Confirm Delete (${selectedExamIds.size})`}
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              disabled={bulkBusyExams}
                              onClick={() => setConfirmBulkDeleteExams(false)}
                              className="text-slate-600 hover:underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={bulkBusyExams}
                              onClick={() => handleBulkSetExamsPublished(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <PlayCircle className="w-3.5 h-3.5" />
                              Activate
                            </button>
                            <button
                              type="button"
                              disabled={bulkBusyExams}
                              onClick={() => handleBulkSetExamsPublished(false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <PauseCircle className="w-3.5 h-3.5" />
                              Deactivate
                            </button>
                            <button
                              type="button"
                              disabled={bulkBusyExams}
                              onClick={() => setConfirmBulkDeleteExams(true)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete ({selectedExamIds.size})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedExamIds(new Set());
                                setConfirmBulkDeleteExams(false);
                              }}
                              className="text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {loadingData && exams.length === 0 ? (
                  <div className="p-8 space-y-3">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="h-12 bg-slate-100 rounded-lg animate-pulse"
                      />
                    ))}
                  </div>
                ) : filteredExams.length === 0 ? (
                  <div className="p-12 text-center">
                    <h3 className="text-base font-semibold text-slate-900 mb-1">
                      {exams.length === 0
                        ? 'No objective exams created yet'
                        : 'No exams match your filter'}
                    </h3>
                    <p className="text-sm text-slate-600 max-w-md mx-auto mb-5">
                      {exams.length === 0
                        ? 'Upload your PDF question bank to auto-generate a shareable exam link.'
                        : 'Try clearing your search query or switching the status filter.'}
                    </p>
                    {exams.length === 0 && (
                      <button
                        type="button"
                        onClick={() => navigateTab('create')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg transition-colors cursor-pointer"
                      >
                        <FilePlus2 className="w-4 h-4" />
                        Create Exam from PDF
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Desktop Interactive Sortable Table (Sticky Header + Scrollable Rows) */}
                    <div className="hidden md:block max-h-[calc(100vh-340px)] min-h-[260px] overflow-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 z-10 bg-slate-100 shadow-[inset_0_-1px_0_#e2e8f0]">
                          <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                            <th className="py-3 pl-4 pr-2 w-10">
                              <span className="sr-only">Select</span>
                            </th>
                            <th className="py-3 px-3">
                              <button
                                type="button"
                                onClick={() => toggleExamSort('title')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer uppercase"
                              >
                                Exam &amp; Module
                                <span>
                                  {examSortKey === 'title'
                                    ? examSortDir === 'asc'
                                      ? '↑'
                                      : '↓'
                                    : '↕'}
                                </span>
                              </button>
                            </th>
                            <th className="py-3 px-3">
                              <button
                                type="button"
                                onClick={() => toggleExamSort('questions')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer uppercase"
                              >
                                Pool Qs
                                <span>
                                  {examSortKey === 'questions'
                                    ? examSortDir === 'asc'
                                      ? '↑'
                                      : '↓'
                                    : '↕'}
                                </span>
                              </button>
                            </th>
                            <th className="py-3 px-3">Exam Qs / Login</th>
                            <th className="py-3 px-3">
                              <button
                                type="button"
                                onClick={() => toggleExamSort('timer')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer uppercase"
                              >
                                Timer (Min)
                                <span>
                                  {examSortKey === 'timer'
                                    ? examSortDir === 'asc'
                                      ? '↑'
                                      : '↓'
                                    : '↕'}
                                </span>
                              </button>
                            </th>
                            <th className="py-3 px-3">Randomize</th>
                            <th className="py-3 px-3">
                              <button
                                type="button"
                                onClick={() => toggleExamSort('status')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer uppercase"
                              >
                                Status
                                <span>
                                  {examSortKey === 'status'
                                    ? examSortDir === 'asc'
                                      ? '↑'
                                      : '↓'
                                    : '↕'}
                                </span>
                              </button>
                            </th>
                            <th className="py-3 px-4 text-right">Download &amp; Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-sm">
                          {filteredExams.map((exam, idx) => {
                            const attempts = submissionCountByExam.get(exam.id) ?? 0;
                            const isConfirmingDelete = confirmDeleteExamId === exam.id;
                            const canManage =
                              exam.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user);
                            const draftVal = durationDrafts[exam.id] ?? String(exam.durationMinutes);
                            const timerDirty =
                              durationDrafts[exam.id] !== undefined &&
                              Number(durationDrafts[exam.id]) !== exam.durationMinutes;
                            const currentServeStr = exam.questionsToServe ? String(exam.questionsToServe) : '';
                            const draftServeVal = serveDrafts[exam.id] ?? currentServeStr;
                            const serveDirty =
                              serveDrafts[exam.id] !== undefined &&
                              serveDrafts[exam.id].trim() !== currentServeStr;

                            return (
                              <tr
                                key={exam.id}
                                className={`transition-colors hover:bg-teal-50/40 ${
                                  selectedExamIds.has(exam.id)
                                    ? 'bg-teal-50/60'
                                    : idx % 2 === 1
                                    ? 'bg-slate-50/40'
                                    : 'bg-white'
                                }`}
                              >
                                <td className="py-3.5 pl-4 pr-2 align-middle">
                                  {canManage && (
                                    <input
                                      type="checkbox"
                                      checked={selectedExamIds.has(exam.id)}
                                      onChange={(e) => {
                                        setConfirmBulkDeleteExams(false);
                                        setSelectedExamIds((prev) => {
                                          const next = new Set(prev);
                                          if (e.target.checked) next.add(exam.id);
                                          else next.delete(exam.id);
                                          return next;
                                        });
                                      }}
                                      aria-label={`Select ${exam.title}`}
                                      className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] cursor-pointer"
                                    />
                                  )}
                                </td>

                                <td className="py-3.5 px-3 max-w-[320px] align-middle">
                                  <div className="font-semibold text-slate-900 leading-snug">
                                    {exam.title}
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                                    <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wide">
                                      {exam.category || 'Computer'}
                                    </span>
                                    <span className="truncate max-w-[180px]">
                                      {exam.subject || 'General'}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        navigateTab('results', { resultsExamId: exam.id })
                                      }
                                      className="text-[#064E4B] font-semibold hover:underline cursor-pointer"
                                    >
                                      {attempts} result{attempts === 1 ? '' : 's'}
                                    </button>
                                  </div>
                                  <div className="mt-0.5 text-[11px] font-mono text-slate-400">
                                    {exam.id}
                                  </div>
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap align-middle">
                                  <div className="flex flex-col items-start gap-1.5">
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 text-xs font-mono font-semibold tabular-nums">
                                      {exam.questionCount} Pool Qs
                                    </span>
                                    {canManage && (
                                      <button
                                        type="button"
                                        disabled={loadingExamDetailId === exam.id}
                                        onClick={() => handleOpenEditExam(exam, 'questions')}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#064E4B] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                                      >
                                        <Plus className="w-3 h-3" />
                                        {loadingExamDetailId === exam.id ? '...' : 'Add / Remove Qs'}
                                      </button>
                                    )}
                                  </div>
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap align-middle">
                                  {canManage && exam.ownerId === 'local_host' ? (
                                    <div className="flex flex-col items-start gap-1">
                                      <div className="inline-flex items-center gap-1">
                                        <input
                                          type="number"
                                          min={1}
                                          max={exam.questionCount}
                                          placeholder="All"
                                          aria-label={`Questions per student for ${exam.title}`}
                                          value={draftServeVal}
                                          onChange={(e) =>
                                            setServeDrafts((prev) => ({
                                              ...prev,
                                              [exam.id]: e.target.value,
                                            }))
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              handleSaveExamServeCount(exam);
                                            }
                                          }}
                                          className="w-16 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                                        />
                                        <button
                                          type="button"
                                          disabled={savingServeId === exam.id || !serveDirty}
                                          onClick={() => handleSaveExamServeCount(exam)}
                                          className={`px-2 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-40 ${
                                            serveDirty
                                              ? 'bg-[#064E4B] text-white hover:bg-[#053D3A]'
                                              : 'bg-slate-100 text-slate-600'
                                          }`}
                                        >
                                          {savingServeId === exam.id ? '...' : 'Set'}
                                        </button>
                                      </div>
                                      <span className="text-[10px] font-medium text-slate-500">
                                        {exam.questionsToServe && exam.questionsToServe < exam.questionCount
                                          ? exam.shuffleQuestions
                                            ? `${exam.questionsToServe} unique / login`
                                            : `First ${exam.questionsToServe} fixed`
                                          : exam.shuffleQuestions
                                          ? `All ${exam.questionCount} shuffled`
                                          : `All ${exam.questionCount} fixed`}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-xs font-mono text-slate-700 tabular-nums">
                                      {getEffectiveExamQuestionCount(exam)} Qs
                                    </span>
                                  )}
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap align-middle">
                                  {canManage ? (
                                    <div className="inline-flex items-center gap-1">
                                      <input
                                        type="number"
                                        min={1}
                                        max={360}
                                        aria-label={`Timer minutes for ${exam.title}`}
                                        value={draftVal}
                                        onChange={(e) =>
                                          setDurationDrafts((prev) => ({
                                            ...prev,
                                            [exam.id]: e.target.value,
                                          }))
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleSaveExamDuration(exam);
                                          }
                                        }}
                                        className="w-16 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                                      />
                                      <button
                                        type="button"
                                        disabled={savingTimerId === exam.id || !timerDirty}
                                        onClick={() => handleSaveExamDuration(exam)}
                                        className={`px-2 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-40 ${
                                          timerDirty
                                            ? 'bg-[#064E4B] text-white hover:bg-[#053D3A]'
                                            : 'bg-slate-100 text-slate-600'
                                        }`}
                                      >
                                        {savingTimerId === exam.id ? '...' : 'Set'}
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-xs font-mono text-slate-700 tabular-nums">
                                      {exam.durationMinutes} min
                                    </span>
                                  )}
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap align-middle">
                                  <button
                                    type="button"
                                    disabled={!canManage || togglingShuffleId === exam.id}
                                    onClick={() => handleToggleShuffle(exam)}
                                    title="Toggle question order randomization per student"
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                                      exam.shuffleQuestions
                                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    <Shuffle className="w-3.5 h-3.5" />
                                    {togglingShuffleId === exam.id
                                      ? '...'
                                      : exam.shuffleQuestions
                                      ? 'Random ON'
                                      : 'Fixed Order'}
                                  </button>
                                </td>

                                <td className="py-3.5 px-3 whitespace-nowrap align-middle">
                                  {canManage ? (
                                    <button
                                      type="button"
                                      disabled={togglingExamId === exam.id}
                                      onClick={() => handleTogglePublish(exam)}
                                      title={
                                        exam.isPublished
                                          ? 'Click to Deactivate exam'
                                          : 'Click to Activate exam'
                                      }
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                                        exam.isPublished
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                          : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                                      }`}
                                    >
                                      <Power className="w-3.5 h-3.5" />
                                      {togglingExamId === exam.id
                                        ? '...'
                                        : exam.isPublished
                                        ? 'Active'
                                        : 'Deactive'}
                                    </button>
                                  ) : (
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                                        exam.isPublished
                                          ? 'bg-emerald-50 text-emerald-700'
                                          : 'bg-amber-50 text-amber-800'
                                      }`}
                                    >
                                      {exam.isPublished ? 'Active' : 'Deactive'}
                                    </span>
                                  )}
                                </td>

                                <td className="py-3.5 px-4 whitespace-nowrap text-right align-middle">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      disabled={downloadingExamId === exam.id}
                                      onClick={() => handleDownloadExamQuestions(exam)}
                                      title="Download questions as Excel (.xlsx)"
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      {downloadingExamId === exam.id ? '...' : 'Excel'}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => copyUrl(exam.id)}
                                      title="Copy exam link"
                                      className="p-1.5 text-[#064E4B] bg-teal-50 hover:bg-teal-100 rounded-md transition-colors cursor-pointer"
                                    >
                                      {copiedId === exam.id ? (
                                        <Check className="w-4 h-4" />
                                      ) : (
                                        <Copy className="w-4 h-4" />
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => onOpenExam(exam.id)}
                                      title="Open test"
                                      className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </button>

                                    {canManage && (
                                      <>
                                        <button
                                          type="button"
                                          disabled={loadingExamDetailId === exam.id}
                                          onClick={() => handleOpenEditExam(exam, 'settings')}
                                          title="Edit exam settings & questions"
                                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                                        >
                                          <Pencil className="w-4 h-4" />
                                        </button>

                                        {isConfirmingDelete ? (
                                          <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-md px-2 py-1">
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteExam(exam)}
                                              className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                                            >
                                              Delete
                                            </button>
                                            <span className="text-slate-300">|</span>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteExamId(null)}
                                              className="text-xs text-slate-600 hover:underline cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteExamId(exam.id)}
                                            title="Delete exam"
                                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile / Small-Screen Responsive Exam Cards */}
                    <div className="md:hidden max-h-[calc(100vh-340px)] overflow-y-auto divide-y divide-slate-200">
                      {filteredExams.map((exam) => {
                        const attempts = submissionCountByExam.get(exam.id) ?? 0;
                        const isConfirmingDelete = confirmDeleteExamId === exam.id;
                        const canManage =
                          exam.ownerId === 'local_host' ? Boolean(localToken) : Boolean(user);
                        const draftVal = durationDrafts[exam.id] ?? String(exam.durationMinutes);
                        const timerDirty =
                          durationDrafts[exam.id] !== undefined &&
                          Number(durationDrafts[exam.id]) !== exam.durationMinutes;
                        const currentServeStr = exam.questionsToServe ? String(exam.questionsToServe) : '';
                        const draftServeVal = serveDrafts[exam.id] ?? currentServeStr;
                        const serveDirty =
                          serveDrafts[exam.id] !== undefined &&
                          serveDrafts[exam.id].trim() !== currentServeStr;

                        return (
                          <div
                            key={exam.id}
                            className={`p-4 space-y-3 ${
                              selectedExamIds.has(exam.id) ? 'bg-teal-50/40' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-start gap-2.5">
                              {canManage && (
                                <input
                                  type="checkbox"
                                  checked={selectedExamIds.has(exam.id)}
                                  onChange={(e) => {
                                    setConfirmBulkDeleteExams(false);
                                    setSelectedExamIds((prev) => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(exam.id);
                                      else next.delete(exam.id);
                                      return next;
                                    });
                                  }}
                                  className="mt-1 w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B]"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold text-slate-900 leading-snug">
                                  {exam.title}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                  <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold uppercase">
                                    {exam.category || 'Computer'}
                                  </span>
                                  <span>
                                    {exam.questionsToServe && exam.questionsToServe < exam.questionCount
                                      ? `${exam.questionsToServe} / ${exam.questionCount} Qs`
                                      : `${exam.questionCount} Qs`}
                                  </span>
                                  <span>·</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigateTab('results', { resultsExamId: exam.id })
                                    }
                                    className="text-[#064E4B] font-semibold"
                                  >
                                    {attempts} results
                                  </button>
                                </div>
                              </div>
                            </div>

                            {canManage && (
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <button
                                  type="button"
                                  disabled={loadingExamDetailId === exam.id}
                                  onClick={() => handleOpenEditExam(exam, 'questions')}
                                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 font-semibold text-[#064E4B] bg-teal-50 border border-teal-200 rounded-lg"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  Add / Remove Qs
                                </button>
                                <button
                                  type="button"
                                  disabled={togglingShuffleId === exam.id}
                                  onClick={() => handleToggleShuffle(exam)}
                                  className={`inline-flex items-center justify-center gap-1 px-2.5 py-2 font-semibold rounded-lg border ${
                                    exam.shuffleQuestions
                                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                      : 'bg-slate-50 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  <Shuffle className="w-3.5 h-3.5" />
                                  {exam.shuffleQuestions ? 'Random ON' : 'Fixed Order'}
                                </button>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              {canManage && exam.ownerId === 'local_host' && (
                                <div className="inline-flex items-center gap-1">
                                  <span className="text-[11px] text-slate-500">Show:</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={exam.questionCount}
                                    placeholder="All"
                                    value={draftServeVal}
                                    onChange={(e) =>
                                      setServeDrafts((prev) => ({
                                        ...prev,
                                        [exam.id]: e.target.value,
                                      }))
                                    }
                                    className="w-14 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingServeId === exam.id || !serveDirty}
                                    onClick={() => handleSaveExamServeCount(exam)}
                                    className={`px-2 py-1 text-xs font-semibold rounded-md disabled:opacity-40 ${
                                      serveDirty
                                        ? 'bg-[#064E4B] text-white'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    Set
                                  </button>
                                </div>
                              )}
                              {canManage && (
                                <div className="inline-flex items-center gap-1">
                                  <span className="text-[11px] text-slate-500">Timer:</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={360}
                                    value={draftVal}
                                    onChange={(e) =>
                                      setDurationDrafts((prev) => ({
                                        ...prev,
                                        [exam.id]: e.target.value,
                                      }))
                                    }
                                    className="w-14 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingTimerId === exam.id || !timerDirty}
                                    onClick={() => handleSaveExamDuration(exam)}
                                    className={`px-2 py-1 text-xs font-semibold rounded-md disabled:opacity-40 ${
                                      timerDirty
                                        ? 'bg-[#064E4B] text-white'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    Set
                                  </button>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5">
                                {canManage && (
                                  <button
                                    type="button"
                                    disabled={togglingExamId === exam.id}
                                    onClick={() => handleTogglePublish(exam)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border ${
                                      exam.isPublished
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    <Power className="w-3 h-3" />
                                    {exam.isPublished ? 'Active' : 'Deactive'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={downloadingExamId === exam.id}
                                  onClick={() => handleDownloadExamQuestions(exam)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Excel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => copyUrl(exam.id)}
                                  className="p-1.5 text-[#064E4B] bg-teal-50 rounded-md"
                                >
                                  {copiedId === exam.id ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenExam(exam.id)}
                                  className="p-1.5 text-slate-600 bg-white border border-slate-300 rounded-md"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                                {canManage && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={loadingExamDetailId === exam.id}
                                      onClick={() => handleOpenEditExam(exam, 'settings')}
                                      title="Edit exam"
                                      className="p-1.5 text-slate-600 bg-slate-100 rounded-md"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    {isConfirmingDelete ? (
                                      <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-md px-2 py-1">
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteExam(exam)}
                                          className="text-xs font-semibold text-red-700"
                                        >
                                          Delete
                                        </button>
                                        <span className="text-slate-300">|</span>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteExamId(null)}
                                          className="text-xs text-slate-600"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteExamId(exam.id)}
                                        title="Delete exam"
                                        className="p-1.5 text-slate-400 hover:text-red-600 bg-red-50/40 rounded-md"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Fixed Table Footer */}
                    <div className="px-4 sm:px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span>
                        Showing <strong className="text-slate-900">{filteredExams.length}</strong> of{' '}
                        <strong className="text-slate-900">{exams.length}</strong> exams
                        {selectedCategoryView && selectedCategoryView !== '__ALL__'
                          ? ` in ${selectedCategoryView}`
                          : ''}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        Total Questions:{' '}
                        <strong className="text-slate-800">
                          {filteredExams.reduce((sum, e) => sum + (e.questionCount || 0), 0)}
                        </strong>
                      </span>
                    </div>
                  </>
                )}
              </div>
              )}
            </div>
          )}

          {/* TAB 2: CREATE / EDIT FROM PDF OR EXCEL */}
          {activeTab === 'create' && (
            <Suspense
              fallback={
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
                  Loading exam editor...
                </div>
              }
            >
              <ExamCreatorPanel
                key={`${editingExam?.id ?? 'new'}_${editorFocusSection}`}
                editingExam={editingExam}
                focusSection={editorFocusSection}
                adminToken={localToken}
                lanBaseUrl={primaryLanBase}
                existingModules={availableModules}
                onSave={handleSaveExam}
                onCancel={() => navigateTab('exams')}
                onOpenExam={onOpenExam}
              />
            </Suspense>
          )}

          {/* TAB 3: EXAM PROCESS (LIVE AUTO-SAVED IN-PROGRESS SESSIONS) */}
          {activeTab === 'process' && (
            <div className="space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    <strong>Live Exam Process Monitor:</strong> Students appear here immediately after login and auto-save on every question. If a student exits early, re-entering the same Name &amp; ID resumes their exam. Once submitted, the entry auto-deletes from here and moves to <strong>Student Results</strong>.
                  </span>
                </div>
                <span className="font-mono text-[11px] text-amber-800 whitespace-nowrap">
                  Auto-sync every 5s
                </span>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                    <div className="relative flex-1 max-w-xs">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Search student name or ID..."
                        value={processSearch}
                        onChange={(e) => setProcessSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                      />
                    </div>

                    <select
                      value={processExamFilter}
                      onChange={(e) => setProcessExamFilter(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    >
                      <option value="all">All Exams ({sessions.length})</option>
                      {exams.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title} ({sessionCountByExam.get(ex.id) ?? 0})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => refreshDashboard(localToken, user)}
                    disabled={loadingData}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                    Refresh Now
                  </button>
                </div>

                {!localToken ? (
                  <div className="p-12 text-center">
                    <h3 className="text-base font-semibold text-slate-900 mb-1">
                      Sign in with Local Admin Passcode
                    </h3>
                    <p className="text-sm text-slate-600 max-w-md mx-auto">
                      Live LAN Exam Process sessions are hosted on your local server. Sign in using your Local Admin Passcode to monitor in-progress students.
                    </p>
                  </div>
                ) : filteredSessions.length === 0 ? (
                  <div className="p-12 text-center">
                    <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                      <Clock className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mb-1">
                      No exams currently in process
                    </h3>
                    <p className="text-sm text-slate-600 max-w-md mx-auto">
                      When students log in to start an exam, their saved progress appears here in real time. Completed submissions are automatically cleared from this list and shown in Student Results.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    {selectedSessionKeys.size > 0 && (
                      <div className="px-4 py-2.5 bg-red-50/80 border-b border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-red-900">
                          {selectedSessionKeys.size} in-progress session
                          {selectedSessionKeys.size === 1 ? '' : 's'} selected
                        </span>
                        <div className="inline-flex items-center gap-2">
                          {confirmBulkDeleteSessions ? (
                            <div className="inline-flex items-center gap-2 bg-white border border-red-300 rounded-md px-2.5 py-1">
                              <button
                                type="button"
                                disabled={bulkBusySessions}
                                onClick={handleBulkDeleteSessions}
                                className="font-semibold text-red-700 hover:underline cursor-pointer"
                              >
                                {bulkBusySessions
                                  ? 'Deleting...'
                                  : `Confirm Delete (${selectedSessionKeys.size})`}
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                type="button"
                                disabled={bulkBusySessions}
                                onClick={() => setConfirmBulkDeleteSessions(false)}
                                className="text-slate-600 hover:underline cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setConfirmBulkDeleteSessions(true)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete Selected ({selectedSessionKeys.size})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSessionKeys(new Set());
                                  setConfirmBulkDeleteSessions(false);
                                }}
                                className="text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                Clear
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <th className="py-3 pl-4 pr-2 w-10">
                            <input
                              type="checkbox"
                              aria-label="Select all filtered sessions"
                              checked={
                                filteredSessions.length > 0 &&
                                filteredSessions.every((s) => selectedSessionKeys.has(s.sessionKey))
                              }
                              onChange={(e) => {
                                setConfirmBulkDeleteSessions(false);
                                const keys = filteredSessions.map((s) => s.sessionKey);
                                setSelectedSessionKeys((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) {
                                    for (const k of keys) next.add(k);
                                  } else {
                                    for (const k of keys) next.delete(k);
                                  }
                                  return next;
                                });
                              }}
                              className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] cursor-pointer"
                            />
                          </th>
                          <th className="py-3 px-4">Student &amp; ID</th>
                          <th className="py-3 px-4">Exam Module</th>
                          <th className="py-3 px-4">Progress</th>
                          <th className="py-3 px-4 text-center">Current Q</th>
                          <th className="py-3 px-4 text-right">Time Left</th>
                          <th className="py-3 px-4">Status / Last Saved</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-sm">
                        {filteredSessions.map((sess) => {
                          const total = Math.max(1, sess.totalQuestions);
                          const pct = Math.round((sess.answeredCount / total) * 100);
                          const isActiveNow = clockTickMs - sess.lastUpdatedAtMs <= 35000;
                          const isBusy = busySessionKey === sess.sessionKey;

                          return (
                            <tr
                              key={sess.sessionKey}
                              className={`hover:bg-slate-50/70 transition-colors ${
                                selectedSessionKeys.has(sess.sessionKey) ? 'bg-teal-50/40' : ''
                              }`}
                            >
                              <td className="py-3.5 pl-4 pr-2 w-10">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${sess.studentName}`}
                                  checked={selectedSessionKeys.has(sess.sessionKey)}
                                  onChange={(e) => {
                                    setConfirmBulkDeleteSessions(false);
                                    setSelectedSessionKeys((prev) => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(sess.sessionKey);
                                      else next.delete(sess.sessionKey);
                                      return next;
                                    });
                                  }}
                                  className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] cursor-pointer"
                                />
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="font-semibold text-slate-900">
                                  {sess.studentName}
                                </div>
                                <div className="text-xs font-mono text-slate-500">
                                  ID: {sess.studentRollNo}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 max-w-[230px]">
                                <div className="font-medium text-slate-800 truncate">
                                  {sess.examTitle}
                                </div>
                                <div className="text-xs text-slate-500 truncate">
                                  {sess.examSubject}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 min-w-[170px]">
                                <div className="flex items-center justify-between text-xs tabular-nums mb-1">
                                  <span className="font-semibold text-[#064E4B]">
                                    {sess.answeredCount} / {sess.totalQuestions} saved
                                  </span>
                                  <span className="font-mono text-slate-500">{pct}%</span>
                                </div>
                                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#064E4B] transition-all"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                                  Marked: {sess.markedCount} · Visited: {sess.visitedCount}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-center whitespace-nowrap">
                                <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded bg-teal-50 text-[#064E4B] font-mono text-xs font-bold tabular-nums">
                                  Q {String(sess.currentSlot + 1).padStart(3, '0')}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-slate-800 whitespace-nowrap">
                                {formatDurationClock(sess.remainingSeconds)}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="flex items-center gap-1.5 text-xs font-semibold">
                                  <span
                                    className={`w-2 h-2 rounded-full ${
                                      isActiveNow ? 'bg-emerald-500' : 'bg-amber-500'
                                    }`}
                                  />
                                  <span
                                    className={
                                      isActiveNow ? 'text-emerald-700' : 'text-amber-700'
                                    }
                                  >
                                    {isActiveNow ? 'In Process' : 'Exited · Saved'}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                  {formatRelativeTime(sess.lastUpdatedAtMs, clockTickMs)}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  {confirmForceSubmitKey === sess.sessionKey ? (
                                    <div className="inline-flex items-center gap-1.5 bg-teal-50 border border-teal-200 rounded-md px-2 py-1">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleForceSubmitSession(sess)}
                                        className="text-xs font-semibold text-[#064E4B] hover:underline cursor-pointer"
                                      >
                                        Finalize
                                      </button>
                                      <span className="text-slate-300">|</span>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmForceSubmitKey(null)}
                                        className="text-xs text-slate-600 hover:underline cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setConfirmDeleteSessionKey(null);
                                        setConfirmForceSubmitKey(sess.sessionKey);
                                      }}
                                      title="Finalize saved answers into Final Result and remove from Exam Process"
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#064E4B] bg-teal-50 hover:bg-teal-100 rounded-md transition-colors cursor-pointer"
                                    >
                                      <Send className="w-3 h-3" />
                                      Submit Result
                                    </button>
                                  )}

                                  {confirmDeleteSessionKey === sess.sessionKey ? (
                                    <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-md px-2 py-1">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleDeleteSession(sess)}
                                        className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                                      >
                                        Delete
                                      </button>
                                      <span className="text-slate-300">|</span>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteSessionKey(null)}
                                        className="text-xs text-slate-600 hover:underline cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setConfirmForceSubmitKey(null);
                                        setConfirmDeleteSessionKey(sess.sessionKey);
                                      }}
                                      title="Discard saved in-progress session"
                                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: STUDENT RESULTS (FINAL SUBMITTED ONLY) */}
          {activeTab === 'results' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Search student name or roll no..."
                      value={resultsSearch}
                      onChange={(e) => setResultsSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                  </div>

                  <select
                    value={resultsExamFilter}
                    onChange={(e) => setResultsExamFilter(e.target.value)}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                  >
                    <option value="all">All Exams ({submissions.length})</option>
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.title} ({submissionCountByExam.get(ex.id) ?? 0})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={filteredSubmissions.length === 0}
                  onClick={exportResultsCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>

              {filteredSubmissions.length === 0 ? (
                <div className="p-12 text-center">
                  <h3 className="text-base font-semibold text-slate-900 mb-1">
                    No student submissions yet
                  </h3>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Copy any published exam URL and share it on your Wi-Fi network. As soon as students submit, their scores appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  {selectedSubmissionIds.size > 0 && (
                    <div className="px-4 py-2.5 bg-red-50/80 border-b border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-red-900">
                        {selectedSubmissionIds.size} result
                        {selectedSubmissionIds.size === 1 ? '' : 's'} selected
                      </span>
                      <div className="inline-flex items-center gap-2">
                        {confirmBulkDeleteSubs ? (
                          <div className="inline-flex items-center gap-2 bg-white border border-red-300 rounded-md px-2.5 py-1">
                            <button
                              type="button"
                              disabled={bulkBusySubs}
                              onClick={handleBulkDeleteSubmissions}
                              className="font-semibold text-red-700 hover:underline cursor-pointer"
                            >
                              {bulkBusySubs
                                ? 'Deleting...'
                                : `Confirm Delete (${selectedSubmissionIds.size})`}
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              disabled={bulkBusySubs}
                              onClick={() => setConfirmBulkDeleteSubs(false)}
                              className="text-slate-600 hover:underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmBulkDeleteSubs(true)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete Selected ({selectedSubmissionIds.size})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSubmissionIds(new Set());
                                setConfirmBulkDeleteSubs(false);
                              }}
                              className="text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Clear
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label="Select all filtered results"
                            checked={
                              filteredSubmissions.length > 0 &&
                              filteredSubmissions.every((s) => selectedSubmissionIds.has(s.id))
                            }
                            onChange={(e) => {
                              setConfirmBulkDeleteSubs(false);
                              const ids = filteredSubmissions.map((s) => s.id);
                              setSelectedSubmissionIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) {
                                  for (const id of ids) next.add(id);
                                } else {
                                  for (const id of ids) next.delete(id);
                                }
                                return next;
                              });
                            }}
                            className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] cursor-pointer"
                          />
                        </th>
                        <th className="py-3 px-4">Student</th>
                        <th className="py-3 px-4">Exam</th>
                        <th className="py-3 px-4 text-right">Score</th>
                        <th className="py-3 px-4 text-right">Percent</th>
                        <th className="py-3 px-4">Outcome</th>
                        <th className="py-3 px-4 text-right">Time</th>
                        <th className="py-3 px-4">Submitted</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {filteredSubmissions.map((sub) => (
                        <tr
                          key={sub.id}
                          className={`hover:bg-slate-50/70 transition-colors ${
                            selectedSubmissionIds.has(sub.id) ? 'bg-teal-50/40' : ''
                          }`}
                        >
                          <td className="py-3 pl-4 pr-2 w-10">
                            <input
                              type="checkbox"
                              aria-label={`Select ${sub.studentName}`}
                              checked={selectedSubmissionIds.has(sub.id)}
                              onChange={(e) => {
                                setConfirmBulkDeleteSubs(false);
                                setSelectedSubmissionIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(sub.id);
                                  else next.delete(sub.id);
                                  return next;
                                });
                              }}
                              className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {sub.studentName}
                            </div>
                            {sub.studentRollNo && (
                              <div className="text-xs font-mono text-slate-500">
                                {sub.studentRollNo}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-700 max-w-[220px] truncate">
                            {sub.examTitle}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {sub.score}/{sub.maxScore}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {sub.percentage}%
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {sub.passed ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Pass
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                                <XCircle className="w-3.5 h-3.5" />
                                Fail
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                            {formatDurationHuman(sub.timeTakenSeconds)}
                          </td>
                          <td className="py-3 px-4 text-xs tabular-nums text-slate-500 whitespace-nowrap">
                            {new Date(sub.submittedAtMs).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleInspectSubmission(sub)}
                                className="px-2.5 py-1 text-xs font-medium text-[#064E4B] hover:bg-teal-50 rounded-md transition-colors cursor-pointer"
                              >
                                Inspect
                              </button>
                              {confirmDeleteSubId === sub.id ? (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSubmission(sub)}
                                  className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSubId(sub.id)}
                                  title="Delete submission"
                                  className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'trainees' && (
            <div className="space-y-6">
              {/* Dedicated Trainee Portal URL Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#064E4B]">
                    <Users className="w-4 h-4" />
                    <span>Dedicated Trainee Login URL (Email / Mobile Number)</span>
                  </div>
                  <p className="text-sm font-mono font-semibold text-slate-900 mt-1 break-all">
                    {traineePortalUrl}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Share this separate URL with trainees. Existing direct exam links continue working independently without any changes.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={copyTraineePortalUrl}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                  >
                    {copiedTraineeUrl ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-700" />
                        Copied URL
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        Copy Trainee URL
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenTraineePortal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Open Trainee Portal
                  </button>
                </div>
              </div>

              {/* Add New Trainee Form */}
              {localToken && (
                <form
                  onSubmit={handleAddTrainee}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <UserPlus className="w-4 h-4 text-[#064E4B]" />
                    <span>Add New Trainee</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Full Name *"
                      value={newTraineeName}
                      onChange={(e) => setNewTraineeName(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                    <input
                      type="text"
                      placeholder="Father's Name"
                      value={newTraineeFather}
                      onChange={(e) => setNewTraineeFather(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                    <input
                      type="email"
                      required
                      placeholder="Office Email *"
                      value={newTraineeEmail}
                      onChange={(e) => setNewTraineeEmail(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                    <input
                      type="text"
                      required
                      placeholder="10-digit Mobile No *"
                      value={newTraineeMobile}
                      onChange={(e) => setNewTraineeMobile(e.target.value)}
                      className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Designation"
                        value={newTraineeDesignation}
                        onChange={(e) => setNewTraineeDesignation(e.target.value)}
                        className="w-24 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                      />
                      <button
                        type="submit"
                        disabled={addingTrainee}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {addingTrainee ? 'Adding...' : 'Add'}
                      </button>
                    </div>
                  </div>
                  {traineeFormError && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {traineeFormError}
                    </p>
                  )}
                </form>
              )}

              {/* Registered Trainees Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-4 sm:px-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Registered Trainee List ({filteredTrainees.length} / {trainees.length})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Trainees can sign in on <span className="font-mono">/trainee</span> using either their Office Email or 10-digit Mobile Number.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-72">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Search name, email, mobile..."
                      value={traineeSearch}
                      onChange={(e) => setTraineeSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                    />
                  </div>
                </div>

                {filteredTrainees.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No matching trainees found.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          <th className="py-3 px-4">#</th>
                          <th className="py-3 px-4">Name</th>
                          <th className="py-3 px-4">Father&apos;s Name</th>
                          <th className="py-3 px-4">Office Email</th>
                          <th className="py-3 px-4">Designation</th>
                          <th className="py-3 px-4">Mobile No</th>
                          <th className="py-3 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                        {filteredTrainees.map((t, idx) => (
                          <tr key={t.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-4 font-mono text-xs text-slate-400 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-4 font-semibold text-slate-900 whitespace-nowrap">
                              {t.name}
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                              {t.fatherName || '—'}
                            </td>
                            <td className="py-2.5 px-4 text-slate-700 font-mono text-xs">
                              {t.email}
                            </td>
                            <td className="py-2.5 px-4">
                              <span className="inline-flex px-2 py-0.5 text-[11px] font-semibold bg-teal-50 text-[#064E4B] border border-teal-200 rounded">
                                {t.designation}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-900 tabular-nums">
                              {t.mobile}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {t.isSeeded ? (
                                <span className="text-[11px] text-slate-400">Roster</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTrainee(t)}
                                  title="Delete custom trainee"
                                  className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
        </main>
      </div>

      {/* Answer Sheet Inspector Modal */}
      {inspectingSubmission && (inspectedExam || loadingInspectExam) && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="max-w-4xl w-full max-h-[90vh] overflow-y-auto bg-slate-50 border border-slate-200 rounded-xl shadow-xl">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Answer Sheet · {inspectingSubmission.studentName}
                </h2>
                <p className="text-xs text-slate-500">
                  {inspectingSubmission.examTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectingSubmission(null);
                  setInspectedExamOverride(null);
                }}
                className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              {loadingInspectExam || !inspectedExam ? (
                <div className="text-sm text-slate-500 py-8 text-center">
                  Loading answer sheet and question key...
                </div>
              ) : (
                <Suspense
                  fallback={<div className="text-sm text-slate-500">Loading result summary...</div>}
                >
                  <ResultSummaryView
                    exam={inspectedExam}
                    submission={inspectingSubmission}
                    allowBreakdown={true}
                    isAdminInspector={true}
                  />
                </Suspense>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
