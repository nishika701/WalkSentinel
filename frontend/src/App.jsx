import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Clock,
  MapPin,
  Users,
  Wifi,
  WifiOff,
  Volume2,
  VolumeX,
  Plus,
  CheckCircle2,
  History,
  Play,
  RefreshCw,
  Snowflake,
  Copy,
  Check,
  Bell,
  ArrowRight,
  Lock,
  Radio,
  Camera,
  ExternalLink,
  MessageCircle,
  Navigation,
} from 'lucide-react';
import { api } from './api/client';
import ContactsPanel from './components/ContactsPanel';
import EventTimeline from './components/EventTimeline';
import GuardianView from './components/GuardianView';
import { playSafeChime, playWarningBeep } from './utils/audioCue';
import { buildGoogleMapsUrl, captureCurrentPosition } from './utils/geolocation';
import {
  enqueueOfflineAction,
  generateIdempotencyKey,
  getOfflineQueue,
  saveOfflineQueue,
} from './utils/offlineQueue';

const WINTER_TAGS = [
  'Dense Winter Fog',
  'Cold Wave',
  'Heavy Smog / Low Visibility',
  'Poor Street Lighting',
  'Isolated Stretch',
];

const DURATIONS = [
  { label: '30s Demo', seconds: 30 },
  { label: '15 min', seconds: 900 },
  { label: '30 min', seconds: 1800 },
  { label: '45 min', seconds: 2700 },
];

function formatCountdown(secondsLeft) {
  const s = Math.max(0, secondsLeft);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function BrandLogo() {
  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#147A84] via-[#0F5E66] to-[#0A464C] text-white shadow-md shadow-[#0F5E66]/25">
      <svg
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="7" cy="17" r="3" />
        <circle cx="17" cy="7" r="3" />
        <path d="M9.5 14.5L14.5 9.5" />
      </svg>
    </div>
  );
}

export default function App() {
  const initialToken = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('track') || '';
  }, []);

  const [guardianToken, setGuardianToken] = useState(initialToken);
  const [view, setView] = useState('landing'); // landing | app
  const [activeTab, setActiveTab] = useState('dashboard'); // dashboard | start | contacts | history

  const [contactsOverview, setContactsOverview] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [activeSession, setActiveSession] = useState(null);

  // Start walk form state
  const [fromPoint, setFromPoint] = useState('Hauz Khas Metro');
  const [toPoint, setToPoint] = useState('IIT Main Gate');
  const [winterTag, setWinterTag] = useState('Dense Winter Fog');
  const [winterNote, setWinterNote] = useState('');
  const [durationSeconds, setDurationSeconds] = useState(30);
  const [starting, setStarting] = useState(false);

  // Active walk actions
  const [checkpointNote, setCheckpointNote] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [toast, setToast] = useState(null); // { msg, tone: 'ok' | 'warn' | 'err' }

  // Offline resilience simulation + real browser online/offline
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(!navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState(() => getOfflineQueue());
  const [replaying, setReplaying] = useState(false);
  const isOffline = simulatedOffline || browserOffline;

  // Countdown tick
  const [nowMs, setNowMs] = useState(Date.now());
  const lastBeepSecondRef = useRef(null);

  const showToast = useCallback((msg, tone = 'ok') => {
    setToast({ msg, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadInitialData = useCallback(async () => {
    try {
      const [contactsData, sessionsData] = await Promise.all([
        api.getContacts(),
        api.listSessions(),
      ]);
      setContactsOverview(contactsData);
      setSessions(sessionsData);
      const currentActive = sessionsData.find((s) => s.status === 'ACTIVE') || sessionsData[0] || null;
      setActiveSession(currentActive);
    } catch (err) {
      showToast(err.message, 'err');
    }
  }, [showToast]);

  useEffect(() => {
    if (!guardianToken) {
      loadInitialData();
    }
  }, [guardianToken, loadInitialData]);

  // Poll active session every 2.5s so backend SQS auto-escalation reflects immediately
  useEffect(() => {
    if (!activeSession || activeSession.status !== 'ACTIVE' || isOffline) return;

    const timer = setInterval(async () => {
      try {
        const refreshed = await api.getSession(activeSession.id);
        setActiveSession(refreshed);
        setSessions((prev) => prev.map((s) => (s.id === refreshed.id ? refreshed : s)));
      } catch {
        // Ignore transient polling failures
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [activeSession, isOffline]);

  // 1-second UI countdown ticker
  useEffect(() => {
    if (!activeSession || activeSession.status !== 'ACTIVE') return;
    const tick = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(tick);
  }, [activeSession]);

  const secondsLeft = useMemo(() => {
    if (!activeSession || activeSession.status !== 'ACTIVE') return 0;
    return Math.max(0, Math.ceil((new Date(activeSession.expiresAt).getTime() - nowMs) / 1000));
  }, [activeSession, nowMs]);

  const timerProgress = useMemo(() => {
    if (!activeSession || activeSession.status !== 'ACTIVE') return 0;
    const startMs = new Date(activeSession.startedAt).getTime();
    const endMs = new Date(activeSession.expiresAt).getTime();
    const total = Math.max(1, endMs - startMs);
    return Math.min(1, Math.max(0, (endMs - nowMs) / total));
  }, [activeSession, nowMs]);

  useEffect(() => {
    if (!audioEnabled || !activeSession || activeSession.status !== 'ACTIVE') return;
    if (secondsLeft > 0 && secondsLeft <= 10 && lastBeepSecondRef.current !== secondsLeft) {
      lastBeepSecondRef.current = secondsLeft;
      playWarningBeep({ urgent: secondsLeft <= 5 });
    }
  }, [secondsLeft, audioEnabled, activeSession]);

  // Replay offline queue when back online
  const replayOfflineQueue = useCallback(async () => {
    const current = getOfflineQueue();
    if (!current.length || isOffline) return;

    setReplaying(true);
    const remaining = [];
    let replayedCount = 0;

    for (const item of current) {
      try {
        let updated = null;
        if (item.type === 'CHECKPOINT') {
          updated = await api.addCheckpoint(item.sessionId, item.payload, item.idempotencyKey);
        } else if (item.type === 'EXTEND') {
          updated = await api.extendWalk(item.sessionId, item.payload?.extraSeconds || 600, item.idempotencyKey);
        } else if (item.type === 'MARK_SAFE') {
          updated = await api.markSafe(item.sessionId, item.idempotencyKey);
        } else if (item.type === 'SOS') {
          updated = await api.triggerSos(item.sessionId, item.idempotencyKey);
        }
        if (updated) {
          setActiveSession(updated);
          setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        }
        replayedCount += 1;
      } catch (err) {
        if (err.status && err.status >= 400 && err.status < 500) {
          // Terminal state conflict or invalid action; drop from queue
        } else {
          remaining.push(item);
        }
      }
    }

    saveOfflineQueue(remaining);
    setOfflineQueue(remaining);
    setReplaying(false);
    if (replayedCount > 0) {
      showToast(`Synced ${replayedCount} saved update(s).`, 'ok');
    }
  }, [isOffline, showToast]);

  useEffect(() => {
    const handleOnline = () => setBrowserOffline(false);
    const handleOffline = () => setBrowserOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!isOffline && offlineQueue.length > 0) {
      replayOfflineQueue();
    }
  }, [isOffline, offlineQueue.length, replayOfflineQueue]);

  if (guardianToken) {
    return (
      <GuardianView
        shareToken={guardianToken}
        onBack={() => {
          setGuardianToken('');
          const url = new URL(window.location.href);
          url.searchParams.delete('track');
          window.history.replaceState({}, '', url.toString());
        }}
      />
    );
  }

  const handleStartWalk = async (e) => {
    e.preventDefault();
    const combinedRoute = `${fromPoint.trim() || 'Current Location'} -> ${toPoint.trim() || 'Destination'}`;
    setStarting(true);
    lastBeepSecondRef.current = null;
    try {
      const gps = await captureCurrentPosition();
      const created = await api.startWalk(
        {
          routeLabel: combinedRoute,
          winterTag,
          durationSeconds,
          ...(winterNote.trim() ? { note: winterNote.trim() } : {}),
          ...(gps || {}),
        },
        generateIdempotencyKey('start')
      );
      setActiveSession(created);
      setSessions((prev) => [created, ...prev]);
      setActiveTab('dashboard');
      setView('app');
      showToast('Safety timer started! Share your Guardian link if needed.', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      setStarting(false);
    }
  };

  const handleCheckpoint = async (e) => {
    e.preventDefault();
    if (!activeSession) return;
    const idempotencyKey = generateIdempotencyKey('cp');
    const gps = await captureCurrentPosition(2500);
    const payload = {
      note: checkpointNote.trim() || 'Checked in along route',
      ...(gps || {}),
    };

    if (isOffline) {
      const next = enqueueOfflineAction({
        type: 'CHECKPOINT',
        sessionId: activeSession.id,
        payload,
        idempotencyKey,
      });
      setOfflineQueue(next);
      setCheckpointNote('');
      showToast('No signal: checkpoint saved and will sync when you reconnect.', 'warn');
      return;
    }

    try {
      const updated = await api.addCheckpoint(activeSession.id, payload, idempotencyKey);
      setActiveSession(updated);
      setCheckpointNote('');
      showToast('Checkpoint added to your walk.', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeSession) return;
    setUploadingPhoto(true);
    try {
      const presign = await api.presignUpload(activeSession.id, {
        fileName: file.name,
        contentType: file.type || 'image/jpeg',
      });
      await api.uploadToPresignedUrl(presign.uploadUrl, file);
      const gps = await captureCurrentPosition(2500);
      const updated = await api.addCheckpoint(
        activeSession.id,
        {
          note: `Photo proof uploaded: ${file.name}`,
          s3ObjectKey: presign.objectKey,
          ...(gps || {}),
        },
        generateIdempotencyKey('photo')
      );
      setActiveSession(updated);
      showToast('Photo proof added to your walk.', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleExtendWalk = async () => {
    if (!activeSession) return;
    const idempotencyKey = generateIdempotencyKey('extend');

    if (isOffline) {
      const next = enqueueOfflineAction({
        type: 'EXTEND',
        sessionId: activeSession.id,
        payload: { extraSeconds: 600 },
        idempotencyKey,
      });
      setOfflineQueue(next);
      showToast('No signal: +10 min extension saved and will sync when you reconnect.', 'warn');
      return;
    }

    try {
      const updated = await api.extendWalk(activeSession.id, 600, idempotencyKey);
      lastBeepSecondRef.current = null;
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      showToast('Added +10 minutes to your timer.', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  };

  const handleMarkSafe = async () => {
    if (!activeSession) return;
    const idempotencyKey = generateIdempotencyKey('safe');

    if (isOffline) {
      const next = enqueueOfflineAction({
        type: 'MARK_SAFE',
        sessionId: activeSession.id,
        idempotencyKey,
      });
      setOfflineQueue(next);
      showToast("No signal: 'I'm Safe' saved and will sync when you reconnect.", 'warn');
      return;
    }

    try {
      const updated = await api.markSafe(activeSession.id, idempotencyKey);
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (audioEnabled) playSafeChime();
      showToast("Checked in safe — your timer is turned off.", 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  };

  const handleTriggerSos = async () => {
    if (!activeSession) return;
    const idempotencyKey = generateIdempotencyKey('sos');

    if (isOffline) {
      const next = enqueueOfflineAction({
        type: 'SOS',
        sessionId: activeSession.id,
        idempotencyKey,
      });
      setOfflineQueue(next);
      showToast('No signal: SOS saved and will send as soon as you reconnect.', 'warn');
      return;
    }

    try {
      const updated = await api.triggerSos(activeSession.id, idempotencyKey);
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      showToast('Emergency SOS sent! Your contacts are being alerted.', 'err');
    } catch (err) {
      showToast(err.message, 'err');
    }
  };

  const shareUrl = activeSession
    ? `${window.location.origin}/?track=${activeSession.shareToken}`
    : '';

  const whatsappShareUrl = useMemo(() => {
    if (!activeSession || !shareUrl) return '';
    const gpsPart =
      activeSession.lastLatitude != null && activeSession.lastLongitude != null
        ? `\nLast GPS: https://maps.google.com/?q=${activeSession.lastLatitude},${activeSession.lastLongitude}`
        : '';
    const text = `WalkSentinel: I'm walking "${activeSession.routeLabel}" (${activeSession.winterTag}). Track my live status here: ${shareUrl}${gpsPart}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }, [activeSession, shareUrl]);

  const handleCopyShareLink = () => {
    if (!shareUrl) return;
    navigator.clipboard.writeText(shareUrl);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2000);
  };

  const openGuardianPreview = () => {
    if (!activeSession) return;
    const url = new URL(window.location.href);
    url.searchParams.set('track', activeSession.shareToken);
    window.history.replaceState({}, '', url.toString());
    setGuardianToken(activeSession.shareToken);
  };

  const contactCount = contactsOverview?.contacts?.length || 0;
  const ringRadius = 92;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset =
    activeSession?.status === 'ACTIVE'
      ? ringCirc * (1 - timerProgress)
      : activeSession?.status === 'SAFE'
      ? 0
      : ringCirc;

  const isWarning = activeSession?.status === 'ACTIVE' && secondsLeft <= 10;
  const isAlerted = activeSession?.status === 'ESCALATED';

  const navItems = [
    { id: 'dashboard', label: 'Active Walk', icon: ShieldCheck },
    { id: 'start', label: 'Start Walk', icon: Navigation },
    { id: 'contacts', label: 'Contacts', icon: Users, badge: contactCount },
    { id: 'history', label: 'History', icon: History, badge: sessions.length },
  ];

  // ============================
  // LANDING VIEW (tether_ui.tsx)
  // ============================
  if (view === 'landing') {
    const previewSeconds = activeSession?.status === 'ACTIVE' ? secondsLeft : 762;
    const previewOffset =
      activeSession?.status === 'ACTIVE' ? ringOffset : ringCirc * (1 - 762 / 900);
    const previewRoute = activeSession?.routeLabel || `${fromPoint} -> ${toPoint}`;

    return (
      <div className="min-h-screen bg-[#E3DCD1] text-[#2A2E33]">
        {/* Minimal Header */}
        <header className="sticky top-0 z-30 border-b border-[#CBC2B4] bg-[#E3DCD1]/90 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
            <div className="flex items-center gap-2.5">
              <BrandLogo />
              <span className="text-lg font-extrabold tracking-tight text-[#2A2E33]">
                WalkSentinel
              </span>
            </div>

            <nav className="hidden items-center gap-8 text-sm font-semibold text-[#5C5349] md:flex">
              <a href="#flow" className="transition hover:text-[#2A2E33]">How it works</a>
              <a href="#compare" className="transition hover:text-[#2A2E33]">Why WalkSentinel</a>
            </nav>

            <button
              type="button"
              onClick={() => setView('app')}
              className="rounded-full bg-[#0F5E66] px-5 py-2 text-sm font-semibold text-[#F7F4EE] shadow-sm transition hover:bg-[#0A464C] cursor-pointer"
            >
              Open app
            </button>
          </div>
        </header>

        {/* Hero Section */}
        <section className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-6 pt-14 pb-20 lg:grid-cols-12 lg:pt-24 lg:pb-24">
          <div className="space-y-6 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#0F5E66]/25 bg-[#0F5E66]/10 px-3.5 py-1 text-xs font-semibold text-[#0A464C]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#0F5E66]" />
              Built for Indian winter & late-night commutes
            </div>

            <h1 className="font-display text-4xl font-bold leading-[1.08] tracking-[-0.02em] text-[#2A2E33] sm:text-5xl lg:text-[52px]">
              Your battery can die. Your safety check-in shouldn&apos;t.
            </h1>

            <p className="max-w-lg text-base leading-relaxed text-[#5C5349] sm:text-lg">
              Arm a cloud timer before you walk home in winter fog. Check in once when you arrive — or WalkSentinel alerts your trusted contacts automatically with GPS &amp; voice calls.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('start');
                  setView('app');
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#0F5E66] px-6 py-3.5 text-sm font-semibold text-[#F7F4EE] shadow-sm transition hover:bg-[#0A464C] cursor-pointer"
              >
                Start a walk
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('dashboard');
                  setView('app');
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-[#C4B9AA] bg-[#F7F4EE] px-6 py-3.5 text-sm font-semibold text-[#2A2E33] transition hover:bg-[#FCFBF8] cursor-pointer"
              >
                Try live demo
              </button>
            </div>
          </div>

          {/* Product-First Live Countdown Preview */}
          <div className="flex justify-center lg:col-span-6 lg:justify-end">
            <div className="w-full max-w-md space-y-6 rounded-3xl border border-[#3E434A] bg-[#2A2E33] p-6 text-[#F7F4EE] shadow-[0_24px_50px_-20px_rgba(42,46,51,0.38)] sm:p-7">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#7DD3DA]">
                  <Radio className="h-3.5 w-3.5 animate-pulse text-[#7DD3DA]" />
                  {activeSession?.status === 'ACTIVE' ? 'Live timer active' : 'Safety timer preview'}
                </div>
                <span className="text-[11px] font-medium text-[#A8B0B8]">Always-on protection</span>
              </div>

              <div className="flex flex-col items-center py-2">
                <div className="relative flex items-center justify-center">
                  <svg className="h-48 w-48 -rotate-90" viewBox="0 0 220 220">
                    <circle
                      cx="110"
                      cy="110"
                      r={ringRadius}
                      stroke="currentColor"
                      strokeWidth="12"
                      fill="transparent"
                      className="text-[#3E434A]"
                    />
                    <circle
                      cx="110"
                      cy="110"
                      r={ringRadius}
                      stroke="currentColor"
                      strokeWidth="12"
                      fill="transparent"
                      strokeDasharray={ringCirc}
                      strokeDashoffset={previewOffset}
                      strokeLinecap="round"
                      className="text-[#2DD4BF] transition-all duration-700"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="mb-0.5 text-[10px] font-bold uppercase tracking-widest text-[#7DD3DA]">
                      Remaining
                    </span>
                    <span className="font-mono text-4xl font-bold tracking-tight text-white">
                      {formatCountdown(previewSeconds)}
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#A8B0B8]">
                      until auto-alert
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-[#454B54] bg-[#343940] p-3.5 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#A8B0B8]">Route</div>
                  <div className="mt-0.5 truncate font-semibold text-[#F7F4EE]">
                    {previewRoute}
                  </div>
                </div>
                <span className="ml-3 shrink-0 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  {contactCount} watching
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('dashboard');
                    setView('app');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500 cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  I&apos;m Safe
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('dashboard');
                    setView('app');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#4B515A] bg-[#343940] py-2.5 text-xs font-semibold text-[#F7F4EE] transition hover:bg-[#3F454E] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 text-[#7DD3DA]" />
                  +10 min
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 3-Step Flow */}
        <section id="flow" className="mx-auto max-w-6xl border-t border-[#CBC2B4] px-6 py-16">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {[
              {
                step: '01',
                title: 'Set your route & time',
                desc: 'Pick where you are headed, your winter condition, and check-in time. One tap starts your safety timer.',
              },
              {
                step: '02',
                title: 'Walk without draining battery',
                desc: 'Lock your phone. Even if signal drops in an isolated stretch, your updates save and sync automatically.',
              },
              {
                step: '03',
                title: 'Check in — or auto-alert',
                desc: 'Tap "I’m Safe" when you arrive. If time runs out, contacts get an email, SMS, GPS pin, and a phone call.',
              },
            ].map((item) => (
              <div
                key={item.step}
                className="space-y-2.5 rounded-2xl border border-[#CBC2B4] bg-[#F7F4EE] p-6 shadow-xs"
              >
                <span className="inline-flex items-center justify-center rounded-lg bg-[#0F5E66]/10 px-2.5 py-1 font-mono text-xs font-bold text-[#0A464C]">
                  {item.step}
                </span>
                <h3 className="text-base font-bold text-[#2A2E33]">{item.title}</h3>
                <p className="text-sm leading-relaxed text-[#5C5349]">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Why WalkSentinel Comparison */}
        <section id="compare" className="mx-auto max-w-6xl px-6 pb-20">
          <div className="grid grid-cols-1 items-center gap-8 rounded-3xl bg-[#2A2E33] p-8 text-[#F7F4EE] sm:p-10 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <p className="text-xs font-bold uppercase tracking-widest text-[#7DD3DA]">
                Why WalkSentinel
              </p>
              <h2 className="font-display text-3xl font-bold leading-tight tracking-[-0.02em]">
                Peace of mind that survives dead zones.
              </h2>
              <p className="text-sm leading-relaxed text-[#C7CDD4]">
                Most safety apps depend on your phone staying alive to send help. WalkSentinel flips that around so help is already armed in the cloud.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
              <div className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-5">
                <div className="text-xs font-bold uppercase tracking-wider text-[#A8B0B8]">
                  Typical tracking apps
                </div>
                <ul className="space-y-1.5 text-sm text-[#D6DCE2]">
                  <li>• Stops if battery hits 0%</li>
                  <li>• Requires active signal at SOS time</li>
                  <li>• Passive — family must open chat</li>
                </ul>
              </div>
              <div className="space-y-2 rounded-2xl border border-[#2DD4BF]/40 bg-[#0F5E66]/35 p-5">
                <div className="text-xs font-bold uppercase tracking-wider text-[#B8F2F6]">
                  WalkSentinel
                </div>
                <ul className="space-y-1.5 text-sm text-white">
                  <li>• Dead-man&apos;s switch lives in AWS</li>
                  <li>• Voice call + Email + Guardian beep</li>
                  <li>• Offline queue syncs on reconnect</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="border-t border-[#CBC2B4] px-6 py-8">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-sm text-[#6E6459] sm:flex-row">
            <div className="flex items-center gap-2 font-bold text-[#2A2E33]">
              <span>WalkSentinel</span>
              <span className="font-normal text-[#6E6459]">· Cloud check-in for late-night commutes</span>
            </div>
            <button
              type="button"
              onClick={() => setView('app')}
              className="rounded-full bg-[#0F5E66] px-5 py-2 text-xs font-semibold text-[#F7F4EE] transition hover:bg-[#0A464C] cursor-pointer"
            >
              Open WalkSentinel →
            </button>
          </div>
        </footer>
      </div>
    );
  }

  // ============================
  // APP VIEW (4-TAB DASHBOARD)
  // ============================
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#E3DCD1] text-[#2A2E33]">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[#CBC2B4] bg-[#F7F4EE]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-6">
          <button
            type="button"
            onClick={() => setView('landing')}
            className="flex min-w-0 items-center gap-2.5 text-left transition hover:opacity-80 sm:gap-3 cursor-pointer"
            title="Back to landing page"
          >
            <BrandLogo />
            <div className="min-w-0">
              <h1 className="truncate text-base font-extrabold tracking-tight text-[#2A2E33] sm:text-lg">
                WalkSentinel
              </h1>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setView('landing')}
              className="inline-flex items-center rounded-full border border-[#CBC2B4] bg-[#FCFBF8] px-3 py-1.5 text-xs font-semibold text-[#2A2E33] transition hover:bg-[#ECE6DC] cursor-pointer"
            >
              Home
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !simulatedOffline;
                setSimulatedOffline(next);
                showToast(
                  next ? 'Offline mode: updates will save until you reconnect.' : 'Back online! Syncing saved updates.',
                  next ? 'warn' : 'ok'
                );
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 cursor-pointer ${
                isOffline
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
              title="Simulate signal drop"
            >
              {isOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isOffline ? 'Offline' : 'Connected'}</span>
              {offlineQueue.length > 0 && (
                <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">
                  {offlineQueue.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !audioEnabled;
                setAudioEnabled(next);
                if (next) playSafeChime();
              }}
              className="rounded-full border border-[#CBC2B4] bg-[#FCFBF8] p-2 text-[#2A2E33] transition hover:bg-[#ECE6DC] cursor-pointer"
              title="Toggle Web Audio API alerts"
            >
              {audioEnabled ? <Volume2 className="h-4 w-4 text-[#0F5E66]" /> : <VolumeX className="h-4 w-4 text-[#8A7F73]" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout */}
      <div className="relative z-10 mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 pt-5 pb-24 sm:px-6 lg:grid-cols-12 lg:py-6">
        {/* Desktop Sidebar Navigation */}
        <aside className="hidden lg:col-span-3 lg:block">
          <nav className="sticky top-24 flex flex-col gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex shrink-0 items-center justify-between gap-2.5 whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition cursor-pointer ${
                    active
                      ? 'border-[#0F5E66] bg-[#0F5E66] text-[#F7F4EE] shadow-sm'
                      : 'border-[#CBC2B4] bg-[#F7F4EE] text-[#5C5349] hover:bg-[#FCFBF8] hover:text-[#2A2E33]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? 'text-white' : 'text-[#8A7F73]'}`} />
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                        active ? 'bg-white/15 text-white' : 'bg-[#E3DCD1] text-[#5C5349]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content Area */}
        <main className="min-w-0 space-y-6 lg:col-span-9">
          {toast && (
            <div
              className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-sm ${
                toast.tone === 'warn'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : toast.tone === 'err'
                  ? 'border-rose-300 bg-rose-50 text-rose-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              <Bell className="h-4 w-4 shrink-0" />
              <span>{toast.msg}</span>
            </div>
          )}

          {/* TAB 1: ACTIVE WALK DASHBOARD */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {!activeSession ? (
                <div className="rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-8 text-center shadow-sm">
                  <ShieldCheck className="mx-auto h-10 w-10 text-[#0F5E66]" />
                  <h2 className="mt-3 text-xl font-bold text-[#2A2E33]">No active walk yet</h2>
                  <p className="mt-1 text-sm text-[#6E6459]">
                    Arm a cloud dead-man&apos;s switch before heading out.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('start')}
                    className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-[#0F5E66] px-6 py-3 text-sm font-bold text-[#F7F4EE] transition hover:bg-[#0A464C] cursor-pointer"
                  >
                    <Play className="h-4 w-4" /> Start a Safe Walk
                  </button>
                </div>
              ) : (
                <>
                  {/* Hero Countdown Card */}
                  <div
                    className={`relative overflow-hidden rounded-3xl border p-5 transition-colors sm:p-8 ${
                      isAlerted
                        ? 'border-rose-500/60 bg-gradient-to-br from-rose-950 via-[#2A2E33] to-[#202327] text-white'
                        : activeSession.status === 'SAFE'
                        ? 'border-emerald-500/40 bg-gradient-to-br from-emerald-950 via-[#2A2E33] to-[#202327] text-white'
                        : isWarning
                        ? 'border-amber-500/50 bg-gradient-to-br from-amber-950 via-[#2A2E33] to-[#202327] text-white'
                        : 'border-[#3E434A] bg-[#2A2E33] text-[#F7F4EE] shadow-md shadow-[#2A2E33]/20'
                    }`}
                  >
                    <div className="flex flex-col items-center gap-6 sm:gap-8 md:flex-row">
                      {/* Countdown SVG Ring */}
                      <div className="relative flex shrink-0 items-center justify-center">
                        <svg className="h-44 w-44 -rotate-90 sm:h-52 sm:w-52" viewBox="0 0 220 220">
                          <circle
                            cx="110"
                            cy="110"
                            r={ringRadius}
                            stroke="currentColor"
                            strokeWidth="12"
                            fill="transparent"
                            className="text-[#3E434A]"
                          />
                          <circle
                            cx="110"
                            cy="110"
                            r={ringRadius}
                            stroke="currentColor"
                            strokeWidth="12"
                            fill="transparent"
                            strokeDasharray={ringCirc}
                            strokeDashoffset={ringOffset}
                            strokeLinecap="round"
                            className={`transition-all duration-500 ${
                              isAlerted
                                ? 'text-rose-500'
                                : activeSession.status === 'SAFE'
                                ? 'text-emerald-400'
                                : isWarning
                                ? 'text-amber-400'
                                : 'text-[#2DD4BF]'
                            }`}
                          />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                          <span
                            className={`mb-1 text-[10px] font-bold uppercase tracking-widest sm:text-[11px] ${
                              isAlerted
                                ? 'text-rose-400'
                                : activeSession.status === 'SAFE'
                                ? 'text-emerald-400'
                                : isWarning
                                ? 'text-amber-300'
                                : 'text-[#7DD3DA]'
                            }`}
                          >
                            {isAlerted
                              ? 'ALERT SENT'
                              : activeSession.status === 'SAFE'
                              ? 'CHECKED IN SAFE'
                              : 'TIMER ACTIVE'}
                          </span>
                          <span className="font-mono text-4xl font-bold tracking-tight text-white sm:text-5xl">
                            {activeSession.status === 'SAFE'
                              ? 'DONE'
                              : activeSession.status === 'ESCALATED'
                              ? '00:00'
                              : formatCountdown(secondsLeft)}
                          </span>
                          <span className="mt-1 max-w-[140px] text-[11px] font-medium leading-tight tracking-wide text-slate-400">
                            {activeSession.status === 'SAFE'
                              ? 'Cloud timer cancelled'
                              : activeSession.status === 'ESCALATED'
                              ? 'Contacts alerted'
                              : 'Until auto-alert'}
                          </span>
                        </div>
                      </div>

                      {/* Route & Actions */}
                      <div className="w-full flex-1 space-y-5 text-center md:text-left">
                        <div>
                          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-200">
                            <Snowflake className="h-3.5 w-3.5 text-[#7DD3DA]" />
                            {activeSession.winterTag}
                          </div>
                          <h2 className="text-xl font-bold text-white sm:text-2xl">
                            {activeSession.routeLabel}
                          </h2>
                          <p className="mt-1 text-xs text-slate-400">
                            Started {new Date(activeSession.startedAt).toLocaleTimeString()} ·{' '}
                            {contactCount} trusted contact(s) watching
                          </p>
                        </div>

                        <div className="grid grid-cols-2 justify-center gap-2.5 sm:flex sm:flex-wrap sm:gap-3 md:justify-start">
                          {activeSession.status === 'ACTIVE' ? (
                            <>
                              <button
                                type="button"
                                onClick={handleMarkSafe}
                                className="col-span-2 inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3.5 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-500 sm:col-span-1 cursor-pointer"
                              >
                                <CheckCircle2 className="h-5 w-5" />
                                I&apos;m Safe
                              </button>
                              <button
                                type="button"
                                onClick={handleExtendWalk}
                                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-[#4B515A] bg-[#343940] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#3F454E] cursor-pointer"
                              >
                                <Plus className="h-4 w-4 text-[#7DD3DA]" />
                                +10 Min
                              </button>
                              <button
                                type="button"
                                onClick={handleTriggerSos}
                                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-5 py-3.5 text-sm font-semibold text-rose-300 transition hover:bg-rose-500/25 cursor-pointer"
                              >
                                <ShieldAlert className="h-4 w-4" />
                                SOS
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setActiveTab('start')}
                              className="col-span-2 inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0F5E66] px-6 py-3.5 text-sm font-bold text-white shadow-md shadow-[#0F5E66]/25 transition hover:bg-[#0A464C] sm:col-span-1 cursor-pointer"
                            >
                              <Play className="h-4 w-4" />
                              Start New Walk
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Offline Queue Banner */}
                  {offlineQueue.length > 0 && (
                    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center">
                      <div className="flex items-start gap-3">
                        <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                        <div>
                          <h3 className="text-sm font-semibold text-amber-900">
                            {offlineQueue.length} update(s) saved offline
                          </h3>
                          <p className="text-xs text-amber-800">
                            Saved on your device. Will sync automatically when you reconnect.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={replayOfflineQueue}
                        disabled={isOffline || replaying}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${replaying ? 'animate-spin' : ''}`} />
                        Sync Now
                      </button>
                    </div>
                  )}

                  {/* Guardian Share & GPS Card */}
                  <div className="rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-5 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC] px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#6E6459]">
                          Guardian Live View Link
                        </p>
                        <p className="truncate font-mono text-xs text-[#0A464C]">{shareUrl}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopyShareLink}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3 py-1.5 text-xs font-semibold text-[#2A2E33] hover:bg-[#E3DCD1] cursor-pointer"
                        >
                          {copiedShare ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedShare ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={openGuardianPreview}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#0F5E66] px-3 py-1.5 text-xs font-semibold text-[#F7F4EE] hover:bg-[#0A464C] cursor-pointer"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Live View
                        </button>
                        <a
                          href={whatsappShareUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                      </div>
                    </div>

                    {activeSession.lastLatitude != null && activeSession.lastLongitude != null && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0F5E66]/25 bg-[#0F5E66]/10 px-4 py-2.5 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-[#0A464C]">
                          <MapPin className="h-4 w-4 text-[#0F5E66]" />
                          GPS Locked:{' '}
                          <span className="font-mono font-bold">
                            {activeSession.lastLatitude.toFixed(5)}, {activeSession.lastLongitude.toFixed(5)}
                          </span>
                        </span>
                        <a
                          href={buildGoogleMapsUrl(activeSession.lastLatitude, activeSession.lastLongitude)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-bold text-[#0F5E66] hover:underline"
                        >
                          Open Google Maps <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    )}

                    {/* Checkpoint & S3 Photo Upload */}
                    {activeSession.status === 'ACTIVE' && (
                      <form onSubmit={handleCheckpoint} className="flex flex-wrap gap-2 pt-1">
                        <input
                          type="text"
                          value={checkpointNote}
                          onChange={(e) => setCheckpointNote(e.target.value)}
                          placeholder="Log checkpoint (e.g., Crossed AIIMS Flyover)..."
                          className="min-w-[200px] flex-1 rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3.5 py-2.5 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2A2E33] px-4 py-2.5 text-sm font-semibold text-[#F7F4EE] hover:bg-[#3E434A] cursor-pointer"
                        >
                          <MapPin className="h-4 w-4 text-[#7DD3DA]" />
                          Check In
                        </button>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#0F5E66]/35 bg-[#0F5E66]/10 px-4 py-2.5 text-sm font-semibold text-[#0A464C] hover:bg-[#0F5E66]/15">
                          <Camera className="h-4 w-4" />
                          {uploadingPhoto ? 'Uploading...' : 'Photo Proof'}
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handlePhotoUpload}
                            disabled={uploadingPhoto || isOffline}
                            className="hidden"
                          />
                        </label>
                      </form>
                    )}
                  </div>

                  {/* Audit Timeline */}
                  <div className="rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-6 shadow-sm">
                    <h3 className="mb-4 text-xs font-bold uppercase tracking-wider text-[#5C5349]">
                      Walk Timeline ({activeSession.events?.length || 0})
                    </h3>
                    <EventTimeline events={activeSession.events} />
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: START WALK */}
          {activeTab === 'start' && (
            <div className="max-w-2xl rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-6 shadow-sm sm:p-8">
              <div className="mb-6">
                <h2 className="flex items-center gap-2 text-xl font-bold text-[#2A2E33]">
                  <Lock className="h-5 w-5 text-[#0F5E66]" />
                  Start a Safe Walk
                </h2>
                <p className="mt-1 text-sm text-[#6E6459]">
                  Set your route, winter condition, and check-in window. We&apos;ll alert your contacts automatically if you don&apos;t check in.
                </p>
              </div>

              <form onSubmit={handleStartWalk} className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#5C5349]">
                      Starting Point
                    </label>
                    <div className="relative">
                      <MapPin className="absolute top-3 left-3 h-4 w-4 text-[#8A7F73]" />
                      <input
                        type="text"
                        required
                        value={fromPoint}
                        onChange={(e) => setFromPoint(e.target.value)}
                        className="w-full rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] py-2.5 pr-3 pl-9 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
                        placeholder="e.g., Hauz Khas Metro"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#5C5349]">
                      Destination
                    </label>
                    <div className="relative">
                      <MapPin className="absolute top-3 left-3 h-4 w-4 text-[#0F5E66]" />
                      <input
                        type="text"
                        required
                        value={toPoint}
                        onChange={(e) => setToPoint(e.target.value)}
                        className="w-full rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] py-2.5 pr-3 pl-9 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
                        placeholder="e.g., IIT Main Gate"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#5C5349]">
                    Winter / Route Condition
                  </label>
                  <select
                    value={winterTag}
                    onChange={(e) => setWinterTag(e.target.value)}
                    className="w-full rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3.5 py-2.5 text-sm text-[#2A2E33] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
                  >
                    {WINTER_TAGS.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#5C5349]">
                    Winter Visibility Note (optional — helps contacts spot you in fog/dark)
                  </label>
                  <input
                    type="text"
                    value={winterNote}
                    onChange={(e) => setWinterNote(e.target.value)}
                    className="w-full rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3.5 py-2.5 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
                    placeholder="e.g., Wearing dark navy winter jacket & grey scarf, walking via main road"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-xs font-semibold text-[#5C5349]">
                    Check-In Window:{' '}
                    <span className="font-bold text-[#0F5E66]">
                      {durationSeconds < 60 ? `${durationSeconds} seconds (Demo)` : `${Math.round(durationSeconds / 60)} minutes`}
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {DURATIONS.map((d) => (
                      <button
                        key={d.seconds}
                        type="button"
                        onClick={() => setDurationSeconds(d.seconds)}
                        className={`rounded-xl border px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                          durationSeconds === d.seconds
                            ? 'border-[#0F5E66] bg-[#0F5E66] text-[#F7F4EE]'
                            : 'border-[#CBC2B4] bg-[#FCFBF8] text-[#5C5349] hover:bg-[#ECE6DC]'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <span className="text-xs text-[#6E6459]">
                    Notifies <strong className="text-[#2A2E33]">{contactCount}</strong> contact(s) if timer runs out.
                  </span>
                  <button
                    type="submit"
                    disabled={starting || isOffline}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#0F5E66] px-6 py-3 text-sm font-bold text-white shadow-md shadow-[#0F5E66]/25 transition hover:bg-[#0A464C] disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {starting ? 'Arming Cloud Timer...' : 'Start Timer'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 3: TRUSTED CONTACTS */}
          {activeTab === 'contacts' && (
            <ContactsPanel
              overview={contactsOverview}
              onAddContact={async (payload) => {
                await api.addContact(payload);
                const refreshed = await api.getContacts();
                setContactsOverview(refreshed);
                showToast('Trusted contact added!', 'ok');
              }}
              onDeleteContact={async (id) => {
                await api.deleteContact(id);
                const refreshed = await api.getContacts();
                setContactsOverview(refreshed);
                showToast('Trusted contact removed.', 'ok');
              }}
            />
          )}

          {/* TAB 4: WALK HISTORY */}
          {activeTab === 'history' && (
            <div className="rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-6 shadow-sm">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold text-[#2A2E33]">Walk History</h2>
                  <p className="text-sm text-[#6E6459]">
                    Past check-ins and completed commutes. Click any walk to inspect its audit log.
                  </p>
                </div>
                <Clock className="h-5 w-5 text-[#6E6459]" />
              </div>

              {sessions.length === 0 ? (
                <p className="text-sm text-[#6E6459]">No walks recorded yet.</p>
              ) : (
                <div className="space-y-3">
                  {sessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setActiveSession(s);
                        setActiveTab('dashboard');
                      }}
                      className={`flex w-full flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition sm:flex-row sm:items-center cursor-pointer ${
                        activeSession?.id === s.id
                          ? 'border-[#0F5E66] bg-[#0F5E66]/10'
                          : 'border-[#D4CBC0] bg-[#ECE6DC] hover:bg-[#E3DCD1]'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="truncate text-sm font-semibold text-[#2A2E33]">
                          {s.routeLabel}
                        </div>
                        <div className="text-xs text-[#6E6459]">
                          {s.winterTag} · {new Date(s.startedAt).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`inline-flex shrink-0 self-start rounded-full border px-3 py-1 text-[11px] font-bold sm:self-center ${
                          s.status === 'SAFE'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : s.status === 'ESCALATED'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-[#0F5E66]/30 bg-[#0F5E66]/10 text-[#0A464C]'
                        }`}
                      >
                        {s.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Mobile & Tablet Bottom Navigation Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[#CBC2B4] bg-[#F7F4EE]/95 backdrop-blur-md lg:hidden">
        <div className="mx-auto grid h-16 max-w-lg grid-cols-4 px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition cursor-pointer ${
                  active ? 'text-[#0F5E66]' : 'text-[#6E6459] hover:text-[#2A2E33]'
                }`}
              >
                <div className="relative">
                  <Icon className="h-5 w-5" />
                  {item.badge !== undefined && (
                    <span className="absolute -top-1.5 -right-2.5 rounded-full bg-[#0F5E66] px-1 text-[9px] font-bold leading-tight text-white">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="max-w-full truncate px-1">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
