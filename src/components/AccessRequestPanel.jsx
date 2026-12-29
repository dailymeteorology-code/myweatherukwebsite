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
      <code className="mwa-ink" style={{ fontWeight: 700, letterSpacing: '0.08em' }}>{code}</code>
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
    <Card className="p-4 mwa-legacy-card">
      <p className="flex items-center gap-2 font-semibold mwa-ink"><KeyRound className="w-4 h-4" />One code for everyone</p>
      <p className="mt-1 text-sm mwa-ink-mid">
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

  /* An approval makes the person's access code and emails it to them (server/closedSite.js); it is always shown here as well: the email may not go. */
  const { mutate: processRequest, isPending } = useMutation({
    mutationFn: async ({ request, approve }) => ({ request, ...await mwuk.access.answer({ id: request.id, approve, notes: adminNotes }) }),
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
      <p className="text-sm mwa-ink-mid">
        People ask for access on the page they get while the site is closed (Site Control). An approved request gets a code of its own, which opens the site for that person.
      </p>
      {done?.status === 'approved' && (
        <Card className="p-4 mwa-legacy-card">
          <p className="text-sm mwa-ink">
            {done.emailed ? `The code for ${done.request.full_name} has been emailed to ${done.request.email}.` : `No email was sent, so pass this code on to ${done.request.full_name} (${done.request.email}) yourself.`}
          </p>
          <Code code={done.code} />
        </Card>
      )}
      <CodeForEveryone />
      <div>
        <h3 className="text-lg font-semibold mb-4 mwa-ink">
          Pending Requests ({pendingRequests.length})
        </h3>
        {pendingRequests.length === 0 ? (
          <p className="text-sm mwa-ink-mid">No pending requests</p>
        ) : (
          <div className="space-y-3">
            {pendingRequests.map((request) => (
              <Card
                key={request.id}
                className={`p-4 cursor-pointer transition-colors mwa-legacy-card${selectedRequest?.id === request.id ? ' mwa-picked' : ''}`}
                onClick={() => setSelectedRequest(request)}
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <p className="font-semibold mwa-ink">{request.full_name}</p>
                    <p className="text-sm mwa-ink-mid">{request.email}</p>
                    <p className="text-xs mt-1 mwa-ink-dim">{request.reason}</p>
                  </div>
                  {getStatusBadge(request.status)}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {selectedRequest && selectedRequest.status === 'pending' && (
        <Card className="p-6 mwa-legacy-card">
          <h4 className="text-lg font-semibold mb-4 mwa-ink">Review Request</h4>
          <div className="space-y-3 mb-4">
            <div>
              <p className="text-xs font-semibold uppercase mwa-ink-dim">Full Name</p>
              <p className="mwa-ink">{selectedRequest.full_name}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase mwa-ink-dim">Email</p>
              <p className="mwa-ink">{selectedRequest.email}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase mwa-ink-dim">Why they are asking</p>
              <p className="mwa-ink">{selectedRequest.reason}</p>
            </div>
          </div>
          <div className="mb-4">
            <label className="block text-sm font-medium mb-2 mwa-ink-mid">Your own notes (optional)</label>
            <Textarea
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Only admins see these; they are not sent to the person"
              className="min-h-20 mwa-field-bg"
            />
          </div>
          <div className="flex gap-2">
            <Button onClick={() => processRequest({ request: selectedRequest, approve: true })} disabled={isPending} className="flex-1 bg-green-600 hover:bg-green-700 text-white">
              {isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
              Approve and make a code
            </Button>
            <Button onClick={() => processRequest({ request: selectedRequest, approve: false })} disabled={isPending} className="flex-1 bg-red-600 hover:bg-red-700 text-white">
              {isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <XCircle className="w-4 h-4 mr-2" />}
              Reject
            </Button>
          </div>
        </Card>
      )}

      {processedRequests.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold mb-4 mwa-ink">Processed ({processedRequests.length})</h3>
          <div className="space-y-2">
            {processedRequests.map((request) => (
              <Card key={request.id} className="p-3 mwa-legacy-card">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-medium text-sm mwa-ink">{request.full_name}</p>
                    <p className="text-xs mwa-ink-mid">{request.email}{request.email_sent === false ? ' · not told by email' : ''}</p>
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