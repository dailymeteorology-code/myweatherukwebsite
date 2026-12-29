import React, { useState } from 'react';
import { mwuk } from '@/api/mwuk';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, CheckCircle2, XCircle, Clock, Copy, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

/** An access code, with a button that copies it. */
function Code({ code }) {
  const copy = () => navigator.clipboard.writeText(code).then(() => toast.success('Code copied')).catch(() => toast.error('Could not copy: select the code and copy it by hand'));
  return (
    <p className="mt-2 flex items-center gap-2">
      <code className="ad-ink" style={{ fontWeight: 700, letterSpacing: '0.08em' }}>{code}</code>
      <Button size="sm" variant="outline" onClick={copy}><Copy className="w-3.5 h-3.5 mr-1.5" />Copy</Button>
    </p>
  );
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';                  // none that look alike
/** A new code, four letters at a time: K7QF-2MXP-9HDR. */
function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(12));
  return [0, 4, 8].map((i) => [...r.slice(i, i + 4)].map((x) => LETTERS[x % LETTERS.length]).join('')).join('-');
}

/** One code that opens the closed site for anybody who has it (SiteSettings.universal_access_key), beside the codes of single people. */
function CodeForEveryone() {
  const queryClient = useQueryClient();
  const { data: settings, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await mwuk.entities.SiteSettings.list())[0] || null,
  });
  const code = settings?.universal_access_key || '';
  const { mutate: keep, isPending } = useMutation({
    mutationFn: (key) => (settings?.id ? mwuk.entities.SiteSettings.update(settings.id, { universal_access_key: key })
      : mwuk.entities.SiteSettings.create({ site_name: 'MyWeatherUK', universal_access_key: key })),
    onSuccess: (_, key) => { queryClient.invalidateQueries({ queryKey: ['settings'] }); toast.success(key ? 'The new code works from now on' : 'The code no longer opens the site'); },
    onError: (e) => toast.error(`The code was not changed: ${e?.message || 'please try again'}`),
  });
  const make = () => { if (!code || window.confirm('Make a new code? The one you have given out stops working at once.')) keep(newCode()); };
  const drop = () => { if (window.confirm('Take this code away? Nobody can use it to get in after that.')) keep(''); };
  return (
    <Card className="p-4 ad-legacy-card">
      <p className="flex items-center gap-2 font-semibold ad-ink"><KeyRound className="w-4 h-4" />One code for everyone</p>
      <p className="mt-1 text-sm ad-ink-mid">
        {code ? 'Whoever types this code on the closed page gets in, as many people as you give it to.' : 'Make a code to pass round: whoever types it on the closed page gets in, without asking first.'}
      </p>
      {code && <Code code={code} />}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={make} disabled={isLoading || isPending}>
          {isPending ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}{code ? 'Make a new code' : 'Make a code'}
        </Button>
        {code && <Button size="sm" variant="outline" onClick={drop} disabled={isPending}><Trash2 className="w-3.5 h-3.5 mr-1.5" />Take it away</Button>}
      </div>
    </Card>
  );
}

export default function AccessRequestPanel() {
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [done, setDone] = useState(null);                          // the request just dealt with, and its code
  const queryClient = useQueryClient();

  const { data: requests = [], isLoading } = useQuery({
    queryKey: ['accessRequests'],
    queryFn: () => mwuk.entities.AccessRequest.list('-created_date'),
  });

  const { data: codes = [] } = useQuery({ queryKey: ['siteAccessCodes'], queryFn: () => mwuk.entities.SiteAccessCode.list('-created_date') });
  const codeOf = (email) => codes.find((c) => c.is_active && c.code && String(c.email || '').toLowerCase() === String(email || '').toLowerCase())?.code || null;

  /* An approval makes the person's access code, emails it to them, and always shows it here as well: the email may not go (28 Dec 2026: the
     panel said "email sent" whatever happened, and the code was only in the browser's console). */
  const { mutate: processRequest, isPending } = useMutation({
    mutationFn: async ({ request, status }) => {
      let code = null;
      if (status === 'approved') {
        code = codeOf(request.email);
        if (!code) {
          code = newCode();
          await mwuk.entities.SiteAccessCode.create({ email: request.email, code, is_active: true, notes: `For the approved request of ${request.full_name}` });
        }
      }
      const mail = status === 'approved'
        ? { subject: 'Your MyWeatherUK access code', body: `Hi ${request.full_name},\n\nYour request to use MyWeatherUK has been approved. This is your access code:\n\n  ${code}\n\nEnter it under "Sign In" on the website. It is yours alone, so please keep it to yourself.\n\nMyWeatherUK` }
        : { subject: 'Your MyWeatherUK access request', body: `Hi ${request.full_name},\n\nThank you for your interest in MyWeatherUK. We can't give you access at this time.\n\nMyWeatherUK` };
      const sent = await mwuk.sendEmail({ to: request.email, ...mail }).catch((e) => ({ delivered: false, reason: e?.message }));
      await mwuk.entities.AccessRequest.update(request.id, { status, admin_notes: adminNotes, email_sent: !!sent?.delivered });
      return { request, status, code, emailed: !!sent?.delivered, reason: sent?.reason || '' };
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ['accessRequests'] });
      queryClient.invalidateQueries({ queryKey: ['siteAccessCodes'] });
      queryClient.invalidateQueries({ queryKey: ['admin-ov'] });
      setSelectedRequest(null);
      setAdminNotes('');
      setDone(r);
      const what = r.status === 'approved' ? 'Approved' : 'Rejected';
      if (r.emailed) toast.success(`${what}, and ${r.request.email} has been told by email`);
      else toast.warning(`${what}, but no email was sent${r.reason ? `: ${r.reason}` : ''}`);
    },
    onError: (error) => toast.error(error.message || 'The request could not be processed'),
  });

  const pendingRequests = requests.filter(r => r.status === 'pending');
  const processedRequests = requests.filter(r => r.status !== 'pending');

  const getStatusBadge = (status) => {
    switch (status) {
      case 'pending':   return <div className="flex items-center gap-2 text-yellow-600"><Clock className="w-4 h-4" /> Pending</div>;
      case 'approved':  return <div className="flex items-center gap-2 text-green-600"><CheckCircle2 className="w-4 h-4" /> Approved</div>;
      case 'rejected':  return <div className="flex items-center gap-2 text-red-600"><XCircle className="w-4 h-4" /> Rejected</div>;
      default: return status;
    }
  };

  if (isLoading) {
    return <div className="flex items-center justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-sky-500" /></div>;
  }

  return (
    <div className="space-y-6">
      <p className="text-sm ad-ink-mid">
        People ask for access on the page they get while the site is closed (Site Control). An approved request gets a code of its own, which opens the site for that person.
      </p>
      {done?.status === 'approved' && (
        <Card className="p-4 ad-legacy-card">
          <p className="text-sm ad-ink">
            {done.emailed ? `The code for ${done.request.full_name} has been emailed to ${done.request.email}.` : `No email was sent, so pass this code on to ${done.request.full_name} (${done.request.email}) yourself.`}
          </p>
          <Code code={done.code} />
        </Card>
      )}
      <CodeForEveryone />
      <div>
        <h3 className="text-lg font-semibold mb-4 ad-ink">
          Pending Requests ({pendingRequests.length})
        </h3>
        {pendingRequests.length === 0 ? (
          <p className="text-sm ad-ink-mid">No pending requests</p>
        ) : (
          <div className="space-y-3">
            {pendingRequests.map((request) => (
              <Card
                key={request.id}
                className={`p-4 cursor-pointer transition-colors ad-legacy-card${selectedRequest?.id === request.id ? ' ad-picked' : ''}`}
                onClick={() => setSelectedRequest(request)}
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <p className="font-semibold ad-ink">{request.full_name}</p>
                    <p className="text-sm ad-ink-mid">{request.email}</p>
                    <p className="text-xs mt-1 ad-ink-dim">{request.social_media_handle}</p>
                  </div>
                  {getStatusBadge(request.status)}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {selectedRequest && selectedRequest.status === 'pending' && (
        <Card className="p-6 ad-legacy-card">
          <h4 className="text-lg font-semibold mb-4 ad-ink">Review Request</h4>
          <div className="space-y-3 mb-4">
            <div>
              <p className="text-xs font-semibold uppercase ad-ink-dim">Full Name</p>
              <p className="ad-ink">{selectedRequest.full_name}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase ad-ink-dim">Email</p>
              <p className="ad-ink">{selectedRequest.email}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase ad-ink-dim">Why they are asking</p>
              <p className="ad-ink">{selectedRequest.social_media_handle}</p>
            </div>
          </div>
          <div className="mb-4">
            <label className="block text-sm font-medium mb-2 ad-ink-mid">Admin Notes (optional)</label>
            <Textarea
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Add notes or rejection reason..."
              className="min-h-20 ad-field-bg"
            />
          </div>
          <div className="flex gap-2">
            <Button onClick={() => processRequest({ request: selectedRequest, status: 'approved' })} disabled={isPending} className="flex-1 bg-green-600 hover:bg-green-700 text-white">
              {isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
              Approve and make a code
            </Button>
            <Button onClick={() => processRequest({ request: selectedRequest, status: 'rejected' })} disabled={isPending} className="flex-1 bg-red-600 hover:bg-red-700 text-white">
              {isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <XCircle className="w-4 h-4 mr-2" />}
              Reject
            </Button>
          </div>
        </Card>
      )}

      {processedRequests.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold mb-4 ad-ink">Processed ({processedRequests.length})</h3>
          <div className="space-y-2">
            {processedRequests.map((request) => (
              <Card key={request.id} className="p-3 ad-legacy-card">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-medium text-sm ad-ink">{request.full_name}</p>
                    <p className="text-xs ad-ink-mid">{request.email}{request.email_sent === false ? ' · not told by email' : ''}</p>
                    {request.status === 'approved' && codeOf(request.email) && <Code code={codeOf(request.email)} />}
                  </div>
                  {getStatusBadge(request.status)}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}