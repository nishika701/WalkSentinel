import { useState } from 'react';
import { Plus, Trash2, Shield, Mail, Phone } from 'lucide-react';

export default function ContactsPanel({ overview, onAddContact, onDeleteContact }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setSubmitting(true);
    setError('');
    try {
      await onAddContact({ name: name.trim(), email: email.trim(), phone: phone.trim() });
      setName('');
      setEmail('');
      setPhone('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-6 text-[#2A2E33] shadow-sm shadow-[#2A2E33]/5">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F5E66]/10 text-[#0F5E66]">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-[#2A2E33]">Trusted Contacts</h2>
              <p className="text-sm text-[#6E6459]">
                {overview?.userName
                  ? `${overview.userName} · Notified automatically if you don't check in`
                  : 'Notified automatically if you don’t check in on time'}
              </p>
            </div>
          </div>
          <span className="rounded-full border border-[#CBC2B4] bg-[#ECE6DC] px-3 py-1 text-xs font-bold text-[#2A2E33]">
            {overview?.contacts?.length || 0} active
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {(overview?.contacts || []).map((contact) => (
            <div
              key={contact.id}
              className="flex items-start justify-between gap-3 rounded-2xl border border-[#D4CBC0] bg-[#ECE6DC] p-4"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <p className="truncate font-semibold text-[#2A2E33]">{contact.name}</p>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                    Active
                  </span>
                </div>
                <p className="flex items-center gap-1.5 truncate text-xs text-[#5C5349]">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-[#0F5E66]" />
                  <span className="truncate">{contact.email}</span>
                </p>
                {contact.phone && (
                  <p className="flex items-center gap-1.5 text-xs text-[#5C5349]">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-[#0F5E66]" />
                    {contact.phone}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDeleteContact(contact.id)}
                title="Remove contact"
                className="rounded-lg p-2 text-[#8A7F73] transition hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-3xl border border-[#CBC2B4] bg-[#F7F4EE] p-6 text-[#2A2E33] shadow-sm shadow-[#2A2E33]/5">
        <h3 className="text-base font-bold text-[#2A2E33]">Add Trusted Contact</h3>
        <p className="mt-0.5 mb-4 text-xs text-[#6E6459]">
          Contacts receive an alert email, SMS, and automated voice call if a walk expires.
        </p>

        {error && <p className="mb-3 text-xs font-medium text-rose-600">{error}</p>}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <input
            type="text"
            placeholder="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className="rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3.5 py-2.5 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
          />
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3.5 py-2.5 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
          />
          <input
            type="tel"
            placeholder="Phone (+91..., optional)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="rounded-xl border border-[#C4B9AA] bg-[#FCFBF8] px-3.5 py-2.5 text-sm text-[#2A2E33] placeholder:text-[#8A7F73] focus:border-[#0F5E66] focus:ring-2 focus:ring-[#0F5E66]/15 focus:outline-none"
          />
          <div className="flex justify-end sm:col-span-3">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F5E66] px-5 py-2.5 text-sm font-semibold text-[#F7F4EE] transition hover:bg-[#0A464C] disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              {submitting ? 'Adding...' : 'Add Contact'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
