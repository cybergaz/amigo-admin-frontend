'use client';

// "Delete by version": the reversible delete ("Delete (can be restored)") for
// every account on an app version older than the one picked. Super admin only
// (the backend answers 403 otherwise). Each account goes through the same
// delete as the single-user button; a super admin can restore any of them
// from Deleted Accounts.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { RefreshCw, Trash2, UserX } from 'lucide-react';
import {
  api_client,
  apiErrorCode,
  type AppVersionsResponse,
  type BulkDeleteResult,
  type VersionDeleteCandidate,
} from '@/lib/api-client';
import { DELETE_RESTORABLE_COPY, bulkSkipLabel, deleteErrorMessage, formatDateTime } from '@/lib/account-restore';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// Ids per request: small, so each request finishes well inside proxy
// timeouts and the progress moves. The backend accepts up to 500.
const CHUNK_SIZE = 25;

interface DeleteByVersionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Called after a run that deleted at least one account (refresh the table).
  onDeleted: () => void;
}

type Step = 'pick' | 'confirm' | 'running';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const DeleteByVersionDialog: React.FC<DeleteByVersionDialogProps> = ({ open, onOpenChange, onDeleted }) => {
  const [versions, setVersions] = useState<AppVersionsResponse | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [below, setBelow] = useState('');
  const [includeUnknown, setIncludeUnknown] = useState(false);
  const [candidates, setCandidates] = useState<VersionDeleteCandidate[]>([]);
  const [candidatesTotal, setCandidatesTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [step, setStep] = useState<Step>('pick');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  // Drops answers to an older version pick that arrive after a newer one.
  const requestSeq = useRef(0);

  const loadVersions = useCallback(async () => {
    setVersionsLoading(true);
    try {
      const response = await api_client.getAppVersions();
      if (response.success && response.data) {
        setVersions(response.data);
      } else {
        toast.error(deleteErrorMessage(apiErrorCode(response), response.message));
      }
    } catch {
      toast.error('Failed to load app versions');
    } finally {
      setVersionsLoading(false);
    }
  }, []);

  // Fresh state every time the dialog opens.
  useEffect(() => {
    if (!open) return;
    requestSeq.current++;
    setVersions(null);
    setBelow('');
    setIncludeUnknown(false);
    setCandidates([]);
    setCandidatesTotal(0);
    setTruncated(false);
    setSelected(new Set());
    setStep('pick');
    setProgress({ done: 0, total: 0 });
    loadVersions();
  }, [open, loadVersions]);

  // Matching accounts for the current pick, ALL pre-selected.
  useEffect(() => {
    if (!open || !below) {
      // Closed or reset: drop any answer still on its way.
      requestSeq.current++;
      setCandidatesLoading(false);
      return;
    }
    const seq = ++requestSeq.current;
    setCandidatesLoading(true);
    (async () => {
      try {
        const response = await api_client.getVersionDeleteCandidates(below, includeUnknown);
        if (seq !== requestSeq.current) return;
        if (response.success && response.data) {
          setCandidates(response.data.users);
          setCandidatesTotal(response.data.total);
          setTruncated(response.data.truncated);
          setSelected(new Set(response.data.users.map((u) => u.id)));
        } else {
          setCandidates([]);
          setCandidatesTotal(0);
          setTruncated(false);
          setSelected(new Set());
          toast.error(deleteErrorMessage(apiErrorCode(response), response.message));
        }
      } catch {
        if (seq === requestSeq.current) toast.error('Failed to load matching users');
      } finally {
        if (seq === requestSeq.current) setCandidatesLoading(false);
      }
    })();
  }, [open, below, includeUnknown]);

  const selectedCount = selected.size;
  const allSelected = candidates.length > 0 && selectedCount === candidates.length;
  const running = step === 'running';

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(candidates.map((u) => u.id)));
  };

  const runDelete = async () => {
    // Keep the list order (oldest version first).
    const ids = candidates.filter((u) => selected.has(u.id)).map((u) => u.id);
    if (ids.length === 0) return;
    setStep('running');
    setProgress({ done: 0, total: ids.length });

    const results: BulkDeleteResult[] = [];
    let notAttempted = 0;
    let stopMessage: string | null = null;
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      const chunk = ids.slice(i, i + CHUNK_SIZE);
      try {
        const response = await api_client.adminDeleteAccounts(chunk, { below, includeUnknown });
        if (response.success && response.data) {
          results.push(...response.data.results);
        } else {
          // Whole request refused (no permission, server error, ...): stop.
          stopMessage = deleteErrorMessage(apiErrorCode(response), response.message);
          notAttempted = ids.length - i;
          break;
        }
      } catch {
        stopMessage = 'Failed to delete the accounts';
        notAttempted = ids.length - i;
        break;
      }
      setProgress({ done: Math.min(i + chunk.length, ids.length), total: ids.length });
    }

    const deleted = results.filter((r) => r.result === 'deleted').length;
    const failed = results.filter((r) => r.result === 'failed').length + notAttempted;
    const skipReasons = new Map<string, number>();
    for (const r of results) {
      if (r.result === 'skipped') skipReasons.set(r.reason, (skipReasons.get(r.reason) ?? 0) + 1);
    }
    const skipped = [...skipReasons.values()].reduce((s, n) => s + n, 0);

    const parts = [
      skipped > 0
        ? `Skipped ${skipped}: ${[...skipReasons.entries()].map(([reason, n]) => `${n} ${bulkSkipLabel(reason)}`).join(', ')}.`
        : '',
      failed > 0 ? `${plural(failed, 'account', 'accounts')} could not be deleted${stopMessage ? `: ${stopMessage}` : '.'}` : '',
      deleted > 0 ? 'A super admin can restore them from Deleted Accounts.' : '',
    ].filter(Boolean);
    const title = `Deleted ${plural(deleted, 'account', 'accounts')}`;
    const description = parts.join(' ') || undefined;
    if (failed > 0) toast.error(title, { description });
    else if (deleted === 0) toast.warning(title, { description });
    else toast.success(title, { description });

    if (deleted > 0) onDeleted();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!running) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl" showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2">
            <UserX className="h-5 w-5 text-red-600" />
            <span>Delete by version</span>
          </DialogTitle>
          <DialogDescription>
            Delete (can be restored) every account on an app version older than the one you pick.
            Admin accounts and accounts already deleted are never included.
          </DialogDescription>
        </DialogHeader>

        {step === 'pick' && (
          <div className="space-y-4 min-w-0">
            <div className="space-y-2">
              <label className="text-sm font-medium">Older than version</label>
              <Select value={below} onValueChange={setBelow} disabled={versionsLoading || !versions}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={versionsLoading ? 'Loading versions...' : 'Pick a version'} />
                </SelectTrigger>
                <SelectContent>
                  {versions?.versions.map((v) => (
                    <SelectItem key={v.version} value={v.version}>
                      {v.version} ({plural(v.count, 'user', 'users')} on it)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {versions && versions.versions.length === 0 && (
                <p className="text-sm text-gray-500">No user has a known app version.</p>
              )}
              {below && (
                <p className="text-xs text-gray-500">
                  Users on {below} itself and on newer versions are kept.
                </p>
              )}
            </div>

            <div className="flex items-start space-x-3">
              <input
                type="checkbox"
                id="delete-by-version-unknown"
                checked={includeUnknown}
                onChange={(e) => setIncludeUnknown(e.target.checked)}
                disabled={!below}
                className="mt-1 size-5 shrink-0"
              />
              <label htmlFor="delete-by-version-unknown" className="text-sm">
                <span className="font-medium">Also include users with an unknown version</span>
                <span className="block text-gray-500">
                  {versions ? plural(versions.unknown_count, 'user has', 'users have') : 'Users who have'} no app
                  version recorded. Not included unless you tick this.
                </span>
              </label>
            </div>

            {below && (
              <div className="rounded-lg border">
                <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                  <span className="text-sm text-gray-600">
                    {candidatesLoading
                      ? 'Loading matching users...'
                      : `${selectedCount} of ${plural(candidates.length, 'user', 'users')} selected`}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={toggleAll}
                    disabled={candidatesLoading || candidates.length === 0}
                  >
                    {allSelected ? 'Clear' : 'Select all'}
                  </Button>
                </div>
                {truncated && (
                  <p className="px-3 py-2 text-xs text-amber-700 bg-amber-50 border-b">
                    {candidatesTotal} users match; only the first {candidates.length} are listed. Run it again afterwards for the rest.
                  </p>
                )}
                <div className="max-h-80 overflow-y-auto divide-y">
                  {!candidatesLoading && candidates.length === 0 && (
                    <p className="px-3 py-6 text-center text-sm text-gray-500">No users match.</p>
                  )}
                  {candidates.map((u) => (
                    <label
                      key={u.id}
                      className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-gray-50 min-w-0"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(u.id)}
                        onChange={() => toggleOne(u.id)}
                        className="size-4 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium break-words">{u.name}</div>
                        <div className="text-xs text-gray-500 break-all">
                          {u.phone || u.email || 'No number'} · Last seen {formatDateTime(u.last_seen)}
                        </div>
                      </div>
                      <Badge variant={u.app_version ? 'blue' : 'outline'}>{u.app_version || 'Unknown'}</Badge>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 'confirm' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-red-300 bg-red-50 p-4 space-y-2">
              <h3 className="font-semibold text-red-700 flex items-center gap-2">
                <Trash2 className="h-4 w-4" />
                Delete {plural(selectedCount, 'account', 'accounts')}?
              </h3>
              <p className="text-sm text-red-700">
                Accounts on a version older than {below}
                {includeUnknown ? ', plus the selected users with an unknown version' : ''}.
              </p>
              <p className="text-sm text-gray-700">{DELETE_RESTORABLE_COPY}</p>
            </div>
          </div>
        )}

        {step === 'running' && (
          <div className="space-y-3 py-2">
            <div className="flex items-center gap-2 text-sm">
              <RefreshCw className="h-4 w-4 animate-spin" />
              Deleting {progress.done} of {progress.total}... Keep this window open.
            </div>
            <div className="h-2 w-full rounded-full bg-gray-200 overflow-hidden">
              <div
                className="h-full bg-red-600 transition-all"
                style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
              />
            </div>
          </div>
        )}

        <DialogFooter className="flex-col sm:flex-row gap-2">
          {step === 'pick' && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} className="w-full sm:w-auto">
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => setStep('confirm')}
                disabled={candidatesLoading || selectedCount === 0}
                className="w-full sm:w-auto bg-red-600 hover:bg-red-700"
              >
                Delete {plural(selectedCount, 'account', 'accounts')} (restorable)
              </Button>
            </>
          )}
          {step === 'confirm' && (
            <>
              <Button variant="outline" onClick={() => setStep('pick')} className="w-full sm:w-auto">
                Back
              </Button>
              <Button
                variant="destructive"
                onClick={runDelete}
                className="w-full sm:w-auto bg-red-600 hover:bg-red-700"
              >
                Yes, delete {plural(selectedCount, 'account', 'accounts')}
              </Button>
            </>
          )}
          {step === 'running' && (
            <Button variant="outline" disabled className="w-full sm:w-auto">
              Deleting...
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default DeleteByVersionDialog;
