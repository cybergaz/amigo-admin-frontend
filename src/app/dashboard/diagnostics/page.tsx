"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Stethoscope,
  Download,
  Send,
  Search,
  Phone,
  IdCard,
  Columns2,
  RefreshCw,
  Trash2,
  CheckCircle2,
  RotateCcw,
  X,
} from "lucide-react";
import Link from "next/link";
import { api_client, type DiagnosticReport } from "@/lib/api-client";
import { toast } from "sonner";
import BouncingBalls from "@/components/ui/bouncing-balls";
import { PageShell } from "@/components/common/page-shell";
import { Select, SelectContent, SelectItem } from "@/components/ui/select";
import { SelectTrigger, SelectValue } from "@radix-ui/react-select";

const LIMIT = 25;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
// Background poll so self-sent reports (and pulled reports that land async)
// show up without a manual refresh.
const POLL_MS = 15000;
// After a pull, the user's app answers seconds-to-minutes later — refresh a few
// times on a tighter cadence so the new report pops in on its own.
const PULL_BURST_MS = [2500, 6000, 12000, 25000, 45000];

type DiagView = "active" | "resolved";

const formatBytes = (n: number | null): string => {
  if (!n || n <= 0) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
};

const formatDate = (s: string | null | undefined): string => {
  if (!s) return "-";
  try {
    return new Date(s).toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return s;
  }
};

function SourceBadge({ source }: { source: string; }) {
  if (source === "pulled" || source === "requested") {
    return <Badge className="bg-violet-100 text-violet-800 hover:bg-violet-100">Pulled</Badge>;
  }
  return <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100">Self</Badge>;
}

export default function Diagnostics() {
  const [reports, setReports] = useState<DiagnosticReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Active (open) vs Resolved section.
  const [view, setView] = useState<DiagView>("active");

  // Download of the raw bundle is super-admin only (sub_admins get 403).
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  // Filter by user id / phone.
  const [searchInput, setSearchInput] = useState("");
  const [userFilter, setUserFilter] = useState("");

  // Row selection for bulk resolve / delete.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [actionBusy, setActionBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Request-a-report dialog.
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestValueType, setRequestValueType] = useState<"phone" | "uuid">("phone");
  const [requestValue, setRequestValue] = useState("");
  const [requestDays, setRequestDays] = useState("7");
  const [requesting, setRequesting] = useState(false);

  const fetchReports = useCallback(
    async (p: number, user: string, v: DiagView, opts?: { silent?: boolean }) => {
      try {
        if (opts?.silent) setRefreshing(true);
        else setLoading(true);
        const res = await api_client.getDiagnosticsReports(p, LIMIT, user || undefined, v === "resolved");
        if (res.success && res.data) {
          setReports(res.data);
          const total = res.totalCount ?? 0;
          setTotalCount(total);
          setTotalPages(Math.max(1, Math.ceil(total / LIMIT)));
          setPage(res.page ?? p);
        } else if (!opts?.silent) {
          toast.error(res.message || "Failed to load diagnostics reports");
        }
      } catch {
        if (!opts?.silent) toast.error("Failed to load diagnostics reports");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  // Latest view/page/filter for the background poll + pull burst, so their
  // timers always refresh what the admin is actually looking at.
  const pollState = useRef({ page, userFilter, view });
  useEffect(() => {
    pollState.current = { page, userFilter, view };
  }, [page, userFilter, view]);

  const reloadCurrent = useCallback(
    (silent = true) => {
      const s = pollState.current;
      fetchReports(s.page, s.userFilter, s.view, { silent });
    },
    [fetchReports],
  );

  useEffect(() => {
    (async () => {
      const perms = await api_client.getUserPermissions();
      if (perms.success && perms.data) setIsSuperAdmin(perms.data.role === "admin");
    })();
    fetchReports(1, "", "active");
  }, [fetchReports]);

  // Background poll: picks up new self-sent reports automatically.
  useEffect(() => {
    const iv = setInterval(() => reloadCurrent(true), POLL_MS);
    return () => clearInterval(iv);
  }, [reloadCurrent]);

  // Clear selection whenever the shown set changes underneath it.
  useEffect(() => {
    setSelected(new Set());
  }, [view, page, userFilter]);

  const switchView = (v: DiagView) => {
    if (v === view) return;
    setView(v);
    setPage(1);
    fetchReports(1, userFilter, v);
  };

  const applySearch = () => {
    const v = searchInput.trim();
    setUserFilter(v);
    fetchReports(1, v, view);
  };

  const clearSearch = () => {
    setSearchInput("");
    setUserFilter("");
    fetchReports(1, "", view);
  };

  const handleDownload = async (r: DiagnosticReport) => {
    try {
      setDownloadingId(r.id);
      const res = await api_client.getDiagnosticsDownloadUrl(r.id);
      if (res.success && res.data?.url) {
        window.open(res.data.url, "_blank", "noopener,noreferrer");
      } else {
        toast.error(res.message || "Could not get a download link");
      }
    } catch {
      toast.error("Could not get a download link");
    } finally {
      setDownloadingId(null);
    }
  };

  // ---- selection helpers ----------------------------------------------------
  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const pageIds = reports.map((r) => r.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggleAllOnPage = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });

  // ---- bulk actions ---------------------------------------------------------
  const handleResolve = async (ids: string[], resolved: boolean) => {
    if (ids.length === 0) return;
    try {
      setActionBusy(true);
      const res = await api_client.resolveDiagnosticsReports(ids, resolved);
      if (res.success) {
        toast.success(resolved ? `Marked ${ids.length} resolved` : `Re-opened ${ids.length}`);
        setSelected(new Set());
        reloadCurrent(true);
      } else {
        toast.error(res.message || "Could not update the reports");
      }
    } catch {
      toast.error("Could not update the reports");
    } finally {
      setActionBusy(false);
    }
  };

  const handleDelete = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    try {
      setActionBusy(true);
      const res = await api_client.deleteDiagnosticsReports(ids);
      if (res.success) {
        toast.success(`Deleted ${res.data?.deleted ?? ids.length} report${ids.length === 1 ? "" : "s"}`);
        setSelected(new Set());
        setDeleteOpen(false);
        // If we just emptied the last page, step back one.
        const s = pollState.current;
        const nextPage = reports.length === ids.length && s.page > 1 ? s.page - 1 : s.page;
        fetchReports(nextPage, s.userFilter, s.view, { silent: true });
      } else {
        toast.error(res.message || "Could not delete the reports");
      }
    } catch {
      toast.error("Could not delete the reports");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRequest = async () => {
    const value = requestValue.trim();
    if (requestValueType == "uuid" && !UUID_RE.test(value)) {
      toast.error("Enter a valid user ID (UUID)");
      return;
    }
    try {
      setRequesting(true);
      const days = Math.min(90, Math.max(1, Number(requestDays) || 7));
      const res = requestValueType == "phone"
        ? await api_client.requestDiagnosticsByPhone(value, days)
        : await api_client.requestDiagnosticsByUuid(value, days);
      if (res.success) {
        toast.success("Request sent — the report will appear here automatically once their app sends it (now, or next time they're online).");
        setRequestOpen(false);
        setRequestValue("");
        // The incoming report is unresolved → make sure we're on Active/page 1,
        // then auto-refresh on a burst so it pops in without a manual reload.
        setView("active");
        setPage(1);
        pollState.current = { page: 1, userFilter, view: "active" };
        fetchReports(1, userFilter, "active", { silent: true });
        PULL_BURST_MS.forEach((ms) => setTimeout(() => reloadCurrent(true), ms));
      } else {
        toast.error(res.message || "Failed to send the request");
      }
    } catch {
      toast.error("Failed to send the request");
    } finally {
      setRequesting(false);
    }
  };

  const selectedCount = selected.size;

  if (loading && reports.length === 0) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <BouncingBalls balls={4} className="fill-black stroke-black" animation="animate-bounce-md" />
      </div>
    );
  }

  return (
    <PageShell className="py-4 sm:py-6 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <Stethoscope className="w-7 h-7 shrink-0 text-accent-rblue-dark" />
            Diagnostics
          </h1>
          <p className="text-muted-foreground mt-1">
            Diagnostic reports users have sent (app logs + device info + sync/delivery
            metadata — no message contents). Use these to troubleshoot delivery disputes.
          </p>
        </div>
        <div className="flex items-center gap-2 sm:shrink-0">
          <Button variant="outline" onClick={() => reloadCurrent(false)} disabled={refreshing} title="Refresh now">
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            <span className="ml-1 hidden sm:inline">Refresh</span>
          </Button>
          <Button onClick={() => setRequestOpen(true)}>
            <Send className="w-4 h-4 mr-1" />
            Pull report
          </Button>
        </div>
      </div>

      {/* Active / Resolved section toggle */}
      <div className="flex items-center gap-2">
        <Button
          variant={view === "active" ? "default" : "outline"}
          size="sm"
          onClick={() => switchView("active")}
        >
          Active
        </Button>
        <Button
          variant={view === "resolved" ? "default" : "outline"}
          size="sm"
          onClick={() => switchView("resolved")}
        >
          <CheckCircle2 className="w-4 h-4 mr-1" />
          Resolved
        </Button>
      </div>

      {/* Search by user id / phone */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          placeholder="Filter by user ID or full phone (e.g. +995500504555)"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") applySearch();
          }}
          className="sm:max-w-md"
        />
        <div className="flex gap-2">
          <Button variant="outline" onClick={applySearch}>
            <Search className="w-4 h-4 mr-1" />
            Search
          </Button>
          {userFilter && (
            <Button variant="ghost" onClick={clearSearch}>
              Clear
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {view === "resolved" ? "Resolved reports" : "Reports"} ({totalCount})
            {refreshing && <RefreshCw className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {/* Bulk action bar */}
          {selectedCount > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <span className="text-sm font-medium">{selectedCount} selected</span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {view === "active" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleResolve([...selected], true)}
                    disabled={actionBusy}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-1" />
                    Mark resolved
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleResolve([...selected], false)}
                    disabled={actionBusy}
                  >
                    <RotateCcw className="w-4 h-4 mr-1" />
                    Re-open
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => setDeleteOpen(true)}
                  disabled={actionBusy}
                >
                  <Trash2 className="w-4 h-4 mr-1" />
                  Delete
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={actionBusy}>
                  <X className="w-4 h-4 mr-1" />
                  Clear
                </Button>
              </div>
            </div>
          )}

          {reports.length === 0 ? (
            <div className="text-center py-12">
              <Stethoscope className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">
                {view === "resolved"
                  ? userFilter
                    ? "No resolved reports for this user"
                    : "No resolved reports yet"
                  : userFilter
                    ? "No reports for this user"
                    : "No diagnostic reports yet"}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">
                        <input
                          type="checkbox"
                          className="h-4 w-4 cursor-pointer rounded border-gray-300 align-middle"
                          checked={allOnPageSelected}
                          onChange={toggleAllOnPage}
                          aria-label="Select all on page"
                        />
                      </TableHead>
                      <TableHead>User ID</TableHead>
                      <TableHead>App</TableHead>
                      <TableHead>Platform</TableHead>
                      <TableHead>Device</TableHead>
                      <TableHead>Size</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>{view === "resolved" ? "Resolved" : "Received"}</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reports.map((r) => (
                      <TableRow key={r.id} className={selected.has(r.id) ? "bg-accent/40" : ""}>
                        <TableCell>
                          <input
                            type="checkbox"
                            className="h-4 w-4 cursor-pointer rounded border-gray-300 align-middle"
                            checked={selected.has(r.id)}
                            onChange={() => toggleOne(r.id)}
                            aria-label="Select report"
                          />
                        </TableCell>
                        <TableCell className="font-mono text-xs">{r.user_id}</TableCell>
                        <TableCell>{r.app_version || "-"}</TableCell>
                        <TableCell>{r.platform || "-"}</TableCell>
                        <TableCell className="max-w-[160px] truncate">{r.device_name || "-"}</TableCell>
                        <TableCell>{formatBytes(r.size_bytes)}</TableCell>
                        <TableCell><SourceBadge source={r.source} /></TableCell>
                        <TableCell>{formatDate(view === "resolved" ? r.resolved_at : r.created_at)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Link href={`/dashboard/diagnostics/${r.id}/compare`}>
                              <Button size="sm" variant="outline">
                                <Columns2 className="w-4 h-4 mr-1" />
                                Compare
                              </Button>
                            </Link>
                            {view === "active" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleResolve([r.id], true)}
                                disabled={actionBusy}
                                title="Mark this report resolved"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleResolve([r.id], false)}
                                disabled={actionBusy}
                                title="Re-open this report"
                              >
                                <RotateCcw className="w-4 h-4" />
                              </Button>
                            )}
                            {isSuperAdmin && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleDownload(r)}
                                disabled={downloadingId === r.id}
                                title="Download the raw JSON bundle (developer)"
                              >
                                <Download className="w-4 h-4 mr-1" />
                                {downloadingId === r.id ? "…" : "JSON"}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden space-y-3">
                {reports.map((r) => (
                  <Card key={r.id} className={selected.has(r.id) ? "ring-2 ring-accent" : ""}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <label className="flex items-start gap-2 min-w-0">
                          <input
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-gray-300"
                            checked={selected.has(r.id)}
                            onChange={() => toggleOne(r.id)}
                            aria-label="Select report"
                          />
                          <span className="font-mono text-xs break-all min-w-0">{r.user_id}</span>
                        </label>
                        <div className="shrink-0"><SourceBadge source={r.source} /></div>
                      </div>
                      <div className="space-y-1 text-sm">
                        <div className="flex justify-between gap-3">
                          <span className="text-muted-foreground shrink-0">App</span>
                          <span className="text-right">{r.app_version || "-"}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-muted-foreground shrink-0">Device</span>
                          <span className="text-right min-w-0 break-words">
                            {[r.device_name, r.platform].filter(Boolean).join(" · ") || "-"}
                          </span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-muted-foreground shrink-0">Size</span>
                          <span className="text-right">{formatBytes(r.size_bytes)}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-muted-foreground shrink-0">
                            {view === "resolved" ? "Resolved" : "Received"}
                          </span>
                          <span className="text-right">
                            {formatDate(view === "resolved" ? r.resolved_at : r.created_at)}
                          </span>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Link href={`/dashboard/diagnostics/${r.id}/compare`} className="block">
                          <Button variant="outline" className="w-full">
                            <Columns2 className="w-4 h-4 mr-1" />
                            Compare phone vs server
                          </Button>
                        </Link>
                        {view === "active" ? (
                          <Button
                            variant="outline"
                            className="w-full"
                            onClick={() => handleResolve([r.id], true)}
                            disabled={actionBusy}
                          >
                            <CheckCircle2 className="w-4 h-4 mr-1" />
                            Mark resolved
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            className="w-full"
                            onClick={() => handleResolve([r.id], false)}
                            disabled={actionBusy}
                          >
                            <RotateCcw className="w-4 h-4 mr-1" />
                            Re-open
                          </Button>
                        )}
                        {isSuperAdmin && (
                          <Button
                            variant="outline"
                            className="w-full"
                            onClick={() => handleDownload(r)}
                            disabled={downloadingId === r.id}
                          >
                            <Download className="w-4 h-4 mr-1" />
                            {downloadingId === r.id ? "Preparing…" : "Download raw JSON (dev)"}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
                  <span className="text-sm text-muted-foreground">
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1 || loading}
                      onClick={() => fetchReports(page - 1, userFilter, view)}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages || loading}
                      onClick={() => fetchReports(page + 1, userFilter, view)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Delete confirmation */}
      <Dialog open={deleteOpen} onOpenChange={(o) => !o && setDeleteOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {selectedCount} report{selectedCount === 1 ? "" : "s"}?</DialogTitle>
            <DialogDescription>
              This permanently deletes the selected report{selectedCount === 1 ? "" : "s"} and their stored bundle
              {selectedCount === 1 ? "" : "s"} from storage. This cannot be undone. If you need the data again later,
              you can pull a fresh report from the user.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={actionBusy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={actionBusy}>
              <Trash2 className="w-4 h-4 mr-1" />
              {actionBusy ? "Deleting…" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Request a report */}
      <Dialog
        open={requestOpen}
        onOpenChange={(open) => {
          if (!open) {
            setRequestOpen(false);
            setRequestValue("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pull a diagnostics report</DialogTitle>
            <DialogDescription>
              Enter the {requestValueType == "phone" ? "Phone Number" : "User ID"}. Their app will send a diagnostics report — now if they&apos;re
              online, or next time they are. They&apos;ll see a notification while it sends; it is
              metadata only (logs + delivery info), never message contents.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 w-full">
            <Select value={requestValueType} onValueChange={(v) => setRequestValueType(v as "phone" | "uuid")}>
              <SelectTrigger defaultValue={"uuid"} className="bg-black text-white text-sm rounded-md flex justify-center items-center w-[30%] cursor-pointer">
                <SelectValue placeholder={requestValueType} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="phone" className="cursor-pointer"><div className="flex justify-center items-center gap-2"><Phone className="size-4" /> Phone</div></SelectItem>
                <SelectItem value="uuid" className="cursor-pointer"> <div className="flex justify-center items-center gap-2"><IdCard className="size-4" /> UUID </div></SelectItem>
              </SelectContent>
            </Select>
            <Input
              placeholder={requestValueType == "phone" ? "Phone number" : "User ID (UUID)"}
              value={requestValue}
              onChange={(e) => setRequestValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleRequest();
              }}
            />
          </div>
          <div className="mt-3">
            <label className="mb-1 block text-sm font-medium text-muted-foreground">
              Days of delivery data to include
            </label>
            <Input
              type="number"
              min={1}
              max={90}
              value={requestDays}
              onChange={(e) => setRequestDays(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleRequest();
              }}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Fewer days = a smaller, faster report. Default 7; max 90.
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setRequestOpen(false);
                setRequestValue("");
              }}
              disabled={requesting}
            >
              Cancel
            </Button>
            <Button onClick={handleRequest} disabled={requesting}>
              <Send className="w-4 h-4 mr-1" />
              {requesting ? "Sending…" : "Pull report"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
