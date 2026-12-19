import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Radio, ShieldCheck, AlertOctagon, Clock, Snowflake, Volume2, VolumeX, MapPin, ExternalLink } from 'lucide-react';
import { api } from '../api/client';
import EventTimeline from './EventTimeline';
import { playSafeChime, playWarningBeep } from '../utils/audioCue';
import { buildGoogleMapsUrl } from '../utils/geolocation';

export default function GuardianView({ shareToken, onBack }) {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [lastPolled, setLastPolled] = useState(null);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [notifEnabled, setNotifEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const prevStatusRef = useRef(null);

  useEffect(() => {
    let active = true;

    const fetchStatus = async () => {
      try {
        const data = await api.trackPublic(shareToken);
        if (active) {
          setSession(data);
          setError('');
          setLastPolled(new Date());
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      }
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [shareToken]);

  useEffect(() => {
    const status = session?.status;
    if (!status) return;

    if (prevStatusRef.current !== null && prevStatusRef.current !== status) {
      if (audioEnabled) {
        if (status === 'ESCALATED') {
          playWarningBeep({ urgent: true });
          setTimeout(() => playWarningBeep({ urgent: true }), 420);
        } else if (status === 'SAFE') {
          playSafeChime();
        }
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        if (status === 'ESCALATED') {
          new Notification('WalkSentinel — URGENT ESCALATION', {
            body: `${session.commuterName} did not check in on "${session.routeLabel}".`,
          });
        } else if (status === 'SAFE') {
          new Notification('WalkSentinel — Arrived Safely', {
            body: `${session.commuterName} checked in SAFE.`,
          });
        }
      }
    }
    prevStatusRef.current = status;
  }, [session?.status, session?.commuterName, session?.routeLabel, audioEnabled]);

  const statusBadge = (status) => {
    if (status === 'SAFE') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
          <ShieldCheck className="h-4 w-4" /> SAFE ARRIVAL
        </span>
      );
    }
    if (status === 'ESCALATED') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-xs font-bold text-rose-300">
          <AlertOctagon className="h-4 w-4" /> ESCALATED — CONTACTS ALERTED
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2DD4BF]/35 bg-[#0F5E66]/40 px-3 py-1 text-xs font-bold text-[#7DD3DA]">
        <Radio className="h-4 w-4 animate-pulse" /> ACTIVE WALK
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-[#E3DCD1] text-[#2A2E33]">
      <div className="mx-auto max-w-3xl px-4 py-8">
        <button
          type="button"
          onClick={onBack}
          className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#CBC2B4] bg-[#F7F4EE] px-4 py-2 text-xs font-semibold text-[#2A2E33] transition hover:bg-[#ECE6DC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> Back to WalkSentinel
        </button>

        <div className="overflow-hidden rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] shadow-md shadow-[#2A2E33]/10">
          {/* Warm Charcoal Header Banner */}
          <div className="bg-[#2A2E33] p-6 text-[#F7F4EE]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#7DD3DA]">
                  Guardian Live View
                </p>
                <h1 className="font-display mt-1 text-2xl font-bold text-white">
                  {session ? session.commuterName : 'Loading walk...'}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {typeof Notification !== 'undefined' && !notifEnabled && (
                  <button
                    type="button"
                    onClick={async () => {
                      const perm = await Notification.requestPermission();
                      setNotifEnabled(perm === 'granted');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#454B54] bg-[#343940] px-3 py-1.5 text-xs font-semibold text-[#7DD3DA] transition hover:bg-[#3F454E] cursor-pointer"
                  >
                    Enable Background Alerts
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const next = !audioEnabled;
                    setAudioEnabled(next);
                    if (next) playSafeChime();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#454B54] bg-[#343940] px-3 py-1.5 text-xs font-semibold text-[#F7F4EE] transition hover:bg-[#3F454E] cursor-pointer"
                  title="Toggle guardian audio alerts (also unlocks browser audio)"
                >
                  {audioEnabled ? <Volume2 className="h-3.5 w-3.5 text-[#7DD3DA]" /> : <VolumeX className="h-3.5 w-3.5 text-[#A8B0B8]" />}
                  {audioEnabled ? 'Alert Sound On' : 'Muted'}
                </button>
                {session && statusBadge(session.status)}
              </div>
            </div>
          </div>

          <div className="p-6">
            {error && (
              <div className="mb-4 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-medium text-rose-800">
                {error}
              </div>
            )}

            {session && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC] p-3.5">
                    <p className="text-xs font-semibold text-[#6E6459]">Route</p>
                    <p className="mt-1 font-semibold text-[#2A2E33]">{session.routeLabel}</p>
                  </div>
                  <div className="rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC] p-3.5">
                    <p className="text-xs font-semibold text-[#6E6459]">Winter Condition</p>
                    <p className="mt-1 inline-flex items-center gap-1.5 font-semibold text-[#0F5E66]">
                      <Snowflake className="h-4 w-4" /> {session.winterTag}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC] p-3.5">
                    <p className="text-xs font-semibold text-[#6E6459]">Deadline</p>
                    <p className="mt-1 inline-flex items-center gap-1.5 font-mono font-bold text-[#2A2E33]">
                      <Clock className="h-4 w-4 text-[#0F5E66]" />
                      {new Date(session.expiresAt).toLocaleTimeString()}
                    </p>
                  </div>
                </div>

                {session.lastLatitude != null && session.lastLongitude != null && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0F5E66]/25 bg-[#0F5E66]/10 px-4 py-3 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[#0A464C]">
                      <MapPin className="h-4 w-4 text-[#0F5E66]" />
                      Last Known GPS:{' '}
                      <span className="font-mono font-bold">
                        {session.lastLatitude.toFixed(5)}, {session.lastLongitude.toFixed(5)}
                      </span>
                    </span>
                    <a
                      href={buildGoogleMapsUrl(session.lastLatitude, session.lastLongitude)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl bg-[#0F5E66] px-3 py-1.5 font-semibold text-[#F7F4EE] transition hover:bg-[#0A464C]"
                    >
                      Open in Google Maps <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                )}

                <div className="mt-6">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#5C5349]">
                      Walk Timeline
                    </h2>
                    {lastPolled && (
                      <span className="font-mono text-xs text-[#8A7F73]">
                        Updated {lastPolled.toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  <EventTimeline events={session.events} />
                </div>

                <div className="mt-5 rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC] px-4 py-3 text-xs text-[#5C5349]">
                  <span className="font-bold text-[#2A2E33]">India Emergency Helplines:</span>{' '}
                  <span className="font-bold text-rose-700">112</span> (National Emergency) ·{' '}
                  <span className="font-bold text-rose-700">1091</span> (Women Helpline) ·{' '}
                  <span className="font-bold text-rose-700">100</span> (Police)
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
