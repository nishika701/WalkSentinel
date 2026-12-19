import { CheckCircle2, AlertTriangle, Navigation, MapPin, Camera, ShieldAlert, Clock, ExternalLink } from 'lucide-react';
import { buildGoogleMapsUrl } from '../utils/geolocation';

const EVENT_META = {
  STARTED: {
    label: 'Walk Started',
    color: 'text-[#0F5E66] bg-[#0F5E66]/10 border-[#0F5E66]/30',
    Icon: Navigation,
  },
  CHECKPOINT: {
    label: 'Checkpoint',
    color: 'text-sky-700 bg-sky-100 border-sky-300',
    Icon: MapPin,
  },
  PHOTO_UPLOADED: {
    label: 'Photo Proof',
    color: 'text-indigo-700 bg-indigo-100 border-indigo-300',
    Icon: Camera,
  },
  EXTENDED: {
    label: 'Timer Extended',
    color: 'text-[#0A464C] bg-[#0F5E66]/10 border-[#0F5E66]/30',
    Icon: Clock,
  },
  MARKED_SAFE: {
    label: 'Arrived Safely',
    color: 'text-emerald-700 bg-emerald-100 border-emerald-300',
    Icon: CheckCircle2,
  },
  SOS_TRIGGERED: {
    label: 'Emergency SOS',
    color: 'text-rose-700 bg-rose-100 border-rose-300',
    Icon: AlertTriangle,
  },
  AUTO_ESCALATED: {
    label: 'Contacts Alerted',
    color: 'text-amber-800 bg-amber-100 border-amber-300',
    Icon: ShieldAlert,
  },
};

export default function EventTimeline({ events = [] }) {
  if (!events.length) {
    return (
      <p className="rounded-2xl border border-dashed border-[#C4B9AA] bg-[#ECE6DC]/50 p-4 text-center text-sm text-[#6E6459]">
        No events recorded yet.
      </p>
    );
  }

  return (
    <ol className="relative space-y-3 border-l-2 border-[#D4CBC0] pl-5">
      {events.map((ev) => {
        const meta = EVENT_META[ev.eventType] || EVENT_META.CHECKPOINT;
        const Icon = meta.Icon;
        return (
          <li key={ev.id} className="relative">
            <span
              className={`absolute -left-[31px] flex h-6 w-6 items-center justify-center rounded-full border ${meta.color}`}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
            <div className="rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC]/75 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-[#2A2E33]">
                  {meta.label}
                </span>
                <span className="font-mono text-xs text-[#6E6459]">
                  {new Date(ev.createdAt).toLocaleTimeString()}
                </span>
              </div>
              {ev.note && <p className="mt-1 text-sm text-[#3E434A]">{ev.note}</p>}
              {ev.latitude != null && ev.longitude != null && (
                <a
                  href={buildGoogleMapsUrl(ev.latitude, ev.longitude)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-[#0F5E66]/25 bg-[#0F5E66]/10 px-2.5 py-1 text-xs font-semibold text-[#0A464C] transition hover:bg-[#0F5E66]/15"
                >
                  <MapPin className="h-3 w-3" />
                  {ev.latitude.toFixed(5)}, {ev.longitude.toFixed(5)}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {ev.s3ObjectKey && (
                <div className="mt-2">
                  {ev.photoUrl ? (
                    <a
                      href={ev.photoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block overflow-hidden rounded-xl border border-[#C4B9AA]"
                    >
                      <img
                        src={ev.photoUrl}
                        alt="Checkpoint proof"
                        className="max-h-40 w-auto object-cover"
                      />
                    </a>
                  ) : (
                    <span className="text-xs font-medium text-indigo-700">Photo attached</span>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
