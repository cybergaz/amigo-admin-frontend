"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  api_client,
  type DiagnosticsComparisonOverview,
  type DiagnosticsComparisonChat,
  type DiagnosticsComparisonChatRow,
  type DiagnosticsComparisonMessage,
  type DiagnosticsMessageStatus,
  type DiagnosticsUsageSession,
} from "@/lib/api-client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import BouncingBalls from "@/components/ui/bouncing-balls";
import {
  ArrowLeft,
  Smartphone,
  Server,
  Search,
  AlertTriangle,
  ChevronRight,
  Activity,
  CheckCircle2,
  XCircle,
  User,
  X,
  CalendarClock,
  Clock,
} from "lucide-react";
import { toast } from "sonner";

// ---------------------------------------------------------------------------
// Delivery comparison viewer. The admin pulled a diagnostics bundle from the
// user's phone (message IDs + delivery/read receipts, no bodies). The backend
// reverse-maps those IDs against the live DB so each message is shown with its
// REAL body + server-side receipts, next to what the phone actually has. This
// is the "catch cheaters / settle 'my message never arrived' disputes" tool.
// ---------------------------------------------------------------------------

const fmt = (ts: string | null | undefined): string => {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
};

const shortId = (id: string | null | undefined): string => (id ? id.slice(0, 8) : "—");

// Human duration: "1h 23m", "4m 12s", "38s". Null/negative → "—".
const fmtDuration = (ms: number | null | undefined): string => {
  if (ms == null || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
};

const chatLabel = (name: string | null, type: string, id: string): string =>
  name && name.trim() ? name : `${type} · ${shortId(id)}`;

// Derive a single delivery state for one side's receipt timestamps.
function receiptState(delivered: string | null, read: string | null): "read" | "delivered" | "pending" {
  if (read) return "read";
  if (delivered) return "delivered";
  return "pending";
}

function ReceiptStateBadge({ delivered, read }: { delivered: string | null; read: string | null }) {
  const s = receiptState(delivered, read);
  if (s === "read") return <Badge variant="positive">Read</Badge>;
  if (s === "delivered") return <Badge variant="blue">Delivered</Badge>;
  return <Badge variant="secondary">Pending</Badge>;
}

const STATUS_META: Record<
  DiagnosticsMessageStatus,
  { label: string; badge: "secondary" | "blue" | "destructiveLite" | "positive"; row: string }
> = {
  match: { label: "Match", badge: "secondary", row: "" },
  mismatch: { label: "Mismatch", badge: "blue", row: "bg-amber-500/5" },
  missing_on_phone: { label: "Not on phone", badge: "destructiveLite", row: "bg-red-500/5" },
  missing_on_server: { label: "Not on server", badge: "destructiveLite", row: "bg-red-500/5" },
};

export default function DiagnosticsComparePage() {
  const params = useParams<{ id: string }>();
  const reportId = params?.id as string;

  const [overview, setOverview] = useState<DiagnosticsComparisonOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [chatSearch, setChatSearch] = useState("");
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [chatDetail, setChatDetail] = useState<DiagnosticsComparisonChat | null>(null);
  const [loadingChat, setLoadingChat] = useState(false);

  const [selectedMessage, setSelectedMessage] = useState<DiagnosticsComparisonMessage | null>(null);
  const [showSync, setShowSync] = useState(false);

  // App-usage panel (on-device foreground sessions pulled in the bundle).
  const [showUsage, setShowUsage] = useState(false);
  const [usageFrom, setUsageFrom] = useState("");
  const [usageTo, setUsageTo] = useState("");

  // In-chat message filters (client-side, over the loaded chat's messages).
  const [msgSearch, setMsgSearch] = useState("");
  const [senderFilter, setSenderFilter] = useState("");
  const [fromDt, setFromDt] = useState("");
  const [toDt, setToDt] = useState("");

  const resetMsgFilters = useCallback(() => {
    setMsgSearch("");
    setSenderFilter("");
    setFromDt("");
    setToDt("");
  }, []);

  const loadOverview = useCallback(async () => {
    if (!reportId) return;
    try {
      setLoadingOverview(true);
      setOverviewError(null);
      const res = await api_client.getDiagnosticsComparison(reportId);
      if (res.success && res.data) {
        setOverview(res.data);
      } else {
        setOverviewError(res.message || "Could not load the comparison");
        toast.error(res.message || "Could not load the comparison");
      }
    } catch {
      setOverviewError("Could not load the comparison");
      toast.error("Could not load the comparison");
    } finally {
      setLoadingOverview(false);
    }
  }, [reportId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const selectChat = useCallback(
    async (chatId: string) => {
      setSelectedChatId(chatId);
      setChatDetail(null);
      setSelectedMessage(null);
      resetMsgFilters();
      try {
        setLoadingChat(true);
        const res = await api_client.getDiagnosticsComparisonChat(reportId, chatId);
        if (res.success && res.data) {
          setChatDetail(res.data);
        } else {
          toast.error(res.message || "Could not load this chat");
        }
      } catch {
        toast.error("Could not load this chat");
      } finally {
        setLoadingChat(false);
      }
    },
    [reportId, resetMsgFilters],
  );

  const filteredChats: DiagnosticsComparisonChatRow[] = useMemo(() => {
    const rows = overview?.chats ?? [];
    const q = chatSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (c) =>
        (c.name ?? "").toLowerCase().includes(q) ||
        c.chat_id.toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q),
    );
  }, [overview, chatSearch]);

  // App-usage sessions filtered by the admin's from/to window (client-side;
  // the bundle holds at most ~30 days of sessions). Filter on the start time.
  const filteredUsage: DiagnosticsUsageSession[] = useMemo(() => {
    const all = overview?.usage?.sessions ?? [];
    const fromMs = usageFrom ? new Date(usageFrom).getTime() : null;
    const toMs = usageTo ? new Date(usageTo).getTime() : null;
    if (fromMs == null && toMs == null) return all;
    return all.filter((s) => {
      if (!s.started_at) return false;
      const t = Date.parse(s.started_at);
      if (Number.isNaN(t)) return false;
      if (fromMs != null && t < fromMs) return false;
      if (toMs != null && t > toMs) return false;
      return true;
    });
  }, [overview, usageFrom, usageTo]);

  const usageTotalMs = useMemo(
    () => filteredUsage.reduce((sum, s) => sum + (s.duration_ms ?? 0), 0),
    [filteredUsage],
  );

  const subjectUserId = overview?.report.user_id ?? "";
  const members = chatDetail?.members ?? {};

  const senderLabel = (senderId: string | null | undefined, fallbackName?: string | null): string => {
    if (!senderId) return fallbackName || "system";
    if (senderId === subjectUserId) return "This user";
    return members[senderId] || fallbackName || shortId(senderId);
  };

  // Best-effort send time for a row: server first, phone as fallback.
  const msgTime = (m: DiagnosticsComparisonMessage): number => {
    const t = m.server?.sent_at ?? m.phone?.sent_at;
    const ms = t ? Date.parse(t) : NaN;
    return Number.isNaN(ms) ? NaN : ms;
  };

  const filtersActive =
    msgSearch.trim() !== "" || senderFilter.trim() !== "" || fromDt !== "" || toDt !== "";

  // Autocomplete options for the sender filter (names + ids of chat members).
  const senderOptions = useMemo(() => {
    const opts: string[] = [];
    for (const [id, name] of Object.entries(members)) {
      if (name) opts.push(name);
      opts.push(id);
    }
    return opts;
  }, [members]);

  const visibleMessages: DiagnosticsComparisonMessage[] = useMemo(() => {
    const all = chatDetail?.messages ?? [];
    const q = msgSearch.trim().toLowerCase();
    const sq = senderFilter.trim().toLowerCase();
    const fromMs = fromDt ? new Date(fromDt).getTime() : null;
    const toMs = toDt ? new Date(toDt).getTime() : null;
    if (!q && !sq && fromMs == null && toMs == null) return all;

    return all.filter((m) => {
      // Message text search: body + id + resolved sender names.
      if (q) {
        const hay = [
          m.server?.body ?? "",
          m.server?.type ?? "",
          m.id,
          senderLabel(m.server?.sender_id, m.server?.sender_name),
          senderLabel(m.phone?.sender_id),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      // Sender filter: matches a raw user id OR a resolved display name, on either side.
      if (sq) {
        const ids = `${m.server?.sender_id ?? ""} ${m.phone?.sender_id ?? ""}`.toLowerCase();
        const names = `${senderLabel(m.server?.sender_id, m.server?.sender_name)} ${senderLabel(
          m.phone?.sender_id,
        )}`.toLowerCase();
        if (!ids.includes(sq) && !names.includes(sq)) return false;
      }

      // From / to window on the send time.
      if (fromMs != null || toMs != null) {
        const t = msgTime(m);
        if (Number.isNaN(t)) return false;
        if (fromMs != null && t < fromMs) return false;
        if (toMs != null && t > toMs) return false;
      }

      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatDetail, msgSearch, senderFilter, fromDt, toDt, subjectUserId, members]);

  if (loadingOverview) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <BouncingBalls balls={4} className="fill-black stroke-black" animation="animate-bounce-md" />
      </div>
    );
  }

  if (overviewError || !overview) {
    return (
      <div className="p-6 space-y-4">
        <Link href="/dashboard/diagnostics" className="inline-flex items-center text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="w-4 h-4 mr-1" /> Back to diagnostics
        </Link>
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <XCircle className="w-10 h-10 mx-auto text-red-500" />
            <p className="text-muted-foreground">{overviewError || "No data for this report."}</p>
            <Button variant="outline" onClick={loadOverview}>Retry</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { report, phone } = overview;
  const app = (phone.app ?? {}) as Record<string, unknown>;

  return (
    <div className="flex flex-col h-[calc(100vh-1rem)] min-h-0 p-3 sm:p-4 gap-3">
      {/* Header */}
      <div className="shrink-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <Link
              href="/dashboard/diagnostics"
              className="inline-flex items-center text-xs text-muted-foreground hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5 mr-1" /> Diagnostics
            </Link>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Activity className="w-5 h-5 text-accent-rblue-dark shrink-0" />
              Delivery comparison
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowUsage((s) => !s)}>
              <Clock className="w-3.5 h-3.5 mr-1" />
              {showUsage ? "Hide" : "Show"} app usage
              {overview.usage && overview.usage.session_count > 0 && (
                <Badge variant="secondary" className="ml-1.5">
                  {overview.usage.session_count}
                </Badge>
              )}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowSync((s) => !s)}>
              {showSync ? "Hide" : "Show"} sync watermarks
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="font-mono">{report.user_id}</span>
          {report.app_version && <span>app {report.app_version}</span>}
          {(report.platform || report.device_name) && (
            <span>{[report.device_name, report.platform].filter(Boolean).join(" · ")}</span>
          )}
          <span>pulled {fmt(report.created_at)}</span>
          <span>phone snapshot {fmt(phone.generated_at)}</span>
          <span>window {phone.window_days}d</span>
          {typeof app["role"] === "string" && <span>role {String(app["role"])}</span>}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-sm bg-red-500/30 border border-red-500/40" />
            on one side only (missing / undelivered)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-sm bg-amber-500/30 border border-amber-500/40" />
            present on both but differs
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-sm bg-muted border" />
            match
          </span>
        </div>
      </div>

      {/* App usage (on-device foreground sessions, collapsible) */}
      {showUsage && (
        <Card className="shrink-0 max-h-[55vh] overflow-auto">
          <CardHeader className="py-3">
            <CardTitle className="text-sm flex flex-wrap items-center gap-2">
              <Clock className="w-4 h-4" /> App usage on this phone
              <span className="font-normal text-xs text-muted-foreground">
                foreground sessions · on-device · last {overview.usage?.retention_days ?? 30} days
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* From / to filter + totals */}
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-0.5">
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground inline-flex items-center gap-1">
                  <CalendarClock className="w-3 h-3" /> From
                </label>
                <Input
                  type="datetime-local"
                  value={usageFrom}
                  onChange={(e) => setUsageFrom(e.target.value)}
                  className="h-9 w-[200px]"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground inline-flex items-center gap-1">
                  <CalendarClock className="w-3 h-3" /> To
                </label>
                <Input
                  type="datetime-local"
                  value={usageTo}
                  onChange={(e) => setUsageTo(e.target.value)}
                  className="h-9 w-[200px]"
                />
              </div>
              {(usageFrom || usageTo) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setUsageFrom("");
                    setUsageTo("");
                  }}
                  className="h-9"
                >
                  <X className="w-4 h-4 mr-1" /> Clear
                </Button>
              )}
              <div className="ml-auto text-right">
                <div className="text-sm font-semibold">{fmtDuration(usageTotalMs)} active</div>
                <div className="text-[11px] text-muted-foreground">
                  {filteredUsage.length} session{filteredUsage.length === 1 ? "" : "s"}
                  {usageFrom || usageTo ? " in range" : ""}
                </div>
              </div>
            </div>

            {/* Sessions table */}
            {!overview.usage || overview.usage.sessions.length === 0 ? (
              <div className="text-center py-6 space-y-1">
                <p className="text-sm text-muted-foreground">No app-usage sessions were recorded on this phone.</p>
                <p className="text-[11px] text-muted-foreground">
                  Usage logging is on-device and forward-only — a phone on an older build, or one not opened since the
                  update, has nothing to report yet.
                </p>
              </div>
            ) : filteredUsage.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No sessions in the selected time range.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Opened</TableHead>
                      <TableHead>Until</TableHead>
                      <TableHead>Duration</TableHead>
                      <TableHead>How it ended</TableHead>
                      <TableHead>App</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredUsage.map((s, i) => (
                      <TableRow key={`${s.started_at ?? ""}-${i}`}>
                        <TableCell className="text-xs whitespace-nowrap">{fmt(s.started_at)}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{fmt(s.ended_at)}</TableCell>
                        <TableCell className="text-xs font-medium whitespace-nowrap">
                          {fmtDuration(s.duration_ms)}
                        </TableCell>
                        <TableCell className="text-xs">
                          {s.open ? (
                            <Badge variant="blue">still open</Badge>
                          ) : s.ended_reason === "recovered" ? (
                            <Badge variant="destructiveLite">app killed</Badge>
                          ) : s.ended_reason === "background" ? (
                            <Badge variant="secondary">backgrounded</Badge>
                          ) : s.ended_reason === "closed" ? (
                            <Badge variant="secondary">closed</Badge>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{s.app_version || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">
              Phone-only signal — the server keeps no usage history, so there is nothing to compare against here. Times
              are your local timezone. “App killed” means the app was terminated without a clean background, so that
              session’s exact end time isn’t known (shown near-zero).
            </p>
          </CardContent>
        </Card>
      )}

      {/* Sync watermarks (secondary, collapsible) */}
      {showSync && (
        <Card className="shrink-0 max-h-[40vh] overflow-auto">
          <CardHeader className="py-3">
            <CardTitle className="text-sm">Per-chat sync watermarks (phone vs server)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Chat</TableHead>
                    <TableHead>unread</TableHead>
                    <TableHead>seq_head</TableHead>
                    <TableHead>last_seq</TableHead>
                    <TableHead>srv_last_seq</TableHead>
                    <TableHead>read (loc/srv)</TableHead>
                    <TableHead>deliv (loc/srv)</TableHead>
                    <TableHead>others r/d</TableHead>
                    <TableHead>need_sync</TableHead>
                    <TableHead>seq_ready</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.sync_compare.map((r, i) => (
                    <TableRow key={r.id ?? i}>
                      <TableCell className="font-mono text-xs">{chatLabel(r.name, r.type ?? "?", r.id ?? "")}</TableCell>
                      <TableCell>{r.unread ?? "—"}</TableCell>
                      <TableCell>{r.seq_head ?? "—"}</TableCell>
                      <TableCell className={r.last_seq !== r.srv_last_seq ? "text-amber-600 font-semibold" : ""}>
                        {r.last_seq ?? "—"}
                      </TableCell>
                      <TableCell className={r.last_seq !== r.srv_last_seq ? "text-amber-600 font-semibold" : ""}>
                        {r.srv_last_seq ?? "—"}
                      </TableCell>
                      <TableCell>{(r.local_read ?? "—") + " / " + (r.server_read ?? "—")}</TableCell>
                      <TableCell>{(r.local_delivered ?? "—") + " / " + (r.server_delivered ?? "—")}</TableCell>
                      <TableCell>{(r.others_read ?? "—") + " / " + (r.others_delivered ?? "—")}</TableCell>
                      <TableCell>{r.need_sync ? <Badge variant="destructiveLite">yes</Badge> : "no"}</TableCell>
                      <TableCell>{r.seq_ready ? "yes" : "no"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Main: left rail + split screen */}
      <div className="flex-1 min-h-0 flex gap-3">
        {/* Left rail: chats */}
        <div className="w-[300px] shrink-0 flex flex-col min-h-0 border rounded-lg bg-card">
          <div className="p-2 border-b shrink-0">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search chats…"
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                className="pl-8 h-9"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {filteredChats.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground text-center">No chats</p>
            ) : (
              filteredChats.map((c) => {
                const active = c.chat_id === selectedChatId;
                return (
                  <button
                    key={c.chat_id}
                    onClick={() => selectChat(c.chat_id)}
                    className={`w-full text-left px-3 py-2.5 border-b last:border-b-0 hover:bg-accent/60 transition-colors ${
                      active ? "bg-accent" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm truncate">
                        {chatLabel(c.name, c.type, c.chat_id)}
                      </span>
                      {c.discrepancy ? (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-muted-foreground/50 shrink-0" />
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                      <span>{c.member_count} members</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Smartphone className="w-3 h-3" />
                        {c.phone_msg_count}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Server className="w-3 h-3" />
                        {c.server_msg_count}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Split screen */}
        <div className="flex-1 min-h-0 flex flex-col border rounded-lg bg-card overflow-hidden">
          {/* Message filter toolbar (client-side over the loaded chat) */}
          {selectedChatId && chatDetail && chatDetail.messages.length > 0 && (
            <div className="shrink-0 border-b bg-muted/20 p-2 space-y-2">
              <div className="flex flex-wrap items-end gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Search messages (text, type, id)…"
                    value={msgSearch}
                    onChange={(e) => setMsgSearch(e.target.value)}
                    className="pl-8 h-9"
                  />
                </div>
                <div className="relative flex-1 min-w-[180px]">
                  <User className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    list="diag-sender-options"
                    placeholder="Sender: user ID or name"
                    value={senderFilter}
                    onChange={(e) => setSenderFilter(e.target.value)}
                    className="pl-8 h-9"
                  />
                  <datalist id="diag-sender-options">
                    {senderOptions.map((o) => (
                      <option key={o} value={o} />
                    ))}
                  </datalist>
                </div>
                <div className="flex flex-col gap-0.5">
                  <label className="text-[10px] uppercase tracking-wide text-muted-foreground inline-flex items-center gap-1">
                    <CalendarClock className="w-3 h-3" /> From
                  </label>
                  <Input
                    type="datetime-local"
                    value={fromDt}
                    onChange={(e) => setFromDt(e.target.value)}
                    className="h-9 w-[200px]"
                  />
                </div>
                <div className="flex flex-col gap-0.5">
                  <label className="text-[10px] uppercase tracking-wide text-muted-foreground inline-flex items-center gap-1">
                    <CalendarClock className="w-3 h-3" /> To
                  </label>
                  <Input
                    type="datetime-local"
                    value={toDt}
                    onChange={(e) => setToDt(e.target.value)}
                    className="h-9 w-[200px]"
                  />
                </div>
                {filtersActive && (
                  <Button variant="ghost" size="sm" onClick={resetMsgFilters} className="h-9">
                    <X className="w-4 h-4 mr-1" /> Clear
                  </Button>
                )}
              </div>
              {filtersActive && (
                <div className="text-[11px] text-muted-foreground">
                  Showing {visibleMessages.length} of {chatDetail.messages.length} messages
                  {fromDt || toDt ? " · times are your local timezone" : ""}
                </div>
              )}
            </div>
          )}

          {/* Sticky column headers */}
          <div className="shrink-0 grid grid-cols-2 border-b bg-muted/40">
            <div className="flex items-center gap-2 px-4 py-2 font-semibold text-sm border-r">
              <Smartphone className="w-4 h-4" /> User&apos;s phone
            </div>
            <div className="flex items-center gap-2 px-4 py-2 font-semibold text-sm">
              <Server className="w-4 h-4" /> Server
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
            {!selectedChatId ? (
              <div className="h-full flex items-center justify-center text-center p-8">
                <p className="text-muted-foreground text-sm">
                  Pick a chat on the left to compare its messages across the phone and the server.
                </p>
              </div>
            ) : loadingChat ? (
              <div className="h-full flex items-center justify-center">
                <BouncingBalls balls={4} className="fill-black stroke-black" animation="animate-bounce-md" />
              </div>
            ) : !chatDetail || chatDetail.messages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center p-8">
                <p className="text-muted-foreground text-sm">No messages in this chat within the report window.</p>
              </div>
            ) : visibleMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 gap-3">
                <p className="text-muted-foreground text-sm">
                  No messages match these filters ({chatDetail.messages.length} total in this chat).
                </p>
                <Button variant="outline" size="sm" onClick={resetMsgFilters}>
                  <X className="w-4 h-4 mr-1" /> Clear filters
                </Button>
              </div>
            ) : (
              <ul className="divide-y">
                {visibleMessages.map((m) => {
                  const meta = STATUS_META[m.status];
                  return (
                    <li
                      key={m.id}
                      className={`grid grid-cols-2 cursor-pointer hover:bg-accent/40 ${meta.row}`}
                      onClick={() => setSelectedMessage(m)}
                    >
                      {/* Phone cell */}
                      <div className="px-4 py-2.5 border-r min-w-0">
                        {!m.phone ? (
                          <span className="text-xs italic text-red-600/80">— not on phone —</span>
                        ) : (
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-medium text-foreground truncate">
                                {senderLabel(m.phone.sender_id)}
                              </span>
                              <span>{fmt(m.phone.sent_at)}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              {m.phone.seq != null && <Badge variant="secondary">seq {m.phone.seq}</Badge>}
                              {m.phone.server_acked ? (
                                <Badge variant="positive">acked</Badge>
                              ) : (
                                <Badge variant="destructiveLite">unacked</Badge>
                              )}
                              {m.phone.is_failed && <Badge variant="destructiveLite">failed</Badge>}
                              {m.phone.deleted && <Badge variant="secondary">deleted</Badge>}
                            </div>
                            <div className="font-mono text-[10px] text-muted-foreground/70 truncate">{m.id}</div>
                          </div>
                        )}
                      </div>

                      {/* Server cell */}
                      <div className="px-4 py-2.5 min-w-0">
                        {!m.server ? (
                          <span className="text-xs italic text-red-600/80">— not on server —</span>
                        ) : (
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-medium text-foreground truncate">
                                {senderLabel(m.server.sender_id, m.server.sender_name)}
                              </span>
                              <span>{fmt(m.server.sent_at)}</span>
                              <Badge variant={meta.badge} className="ml-auto shrink-0">
                                {meta.label}
                              </Badge>
                            </div>
                            <div
                              className={`text-sm break-words ${
                                m.server.deleted ? "line-through text-muted-foreground" : ""
                              }`}
                            >
                              {m.server.body && m.server.body.length > 0
                                ? m.server.body
                                : <span className="text-muted-foreground">[{m.server.type}]</span>}
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              {m.server.seq != null && <Badge variant="secondary">seq {m.server.seq}</Badge>}
                              {m.server.deleted && <Badge variant="secondary">deleted</Badge>}
                              {m.server.replied_to && <Badge variant="outline">reply</Badge>}
                            </div>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Message-info comparison dialog */}
      <Dialog open={!!selectedMessage} onOpenChange={(o) => !o && setSelectedMessage(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Message info — phone vs server</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-1">
                <div className="font-mono text-xs break-all">{selectedMessage?.id}</div>
                <div className="flex flex-wrap gap-x-4 text-xs">
                  <span className="inline-flex items-center gap-1">
                    <Smartphone className="w-3 h-3" /> sent {fmt(selectedMessage?.phone?.sent_at)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Server className="w-3 h-3" /> sent {fmt(selectedMessage?.server?.sent_at)}
                  </span>
                </div>
                {selectedMessage?.server?.body && (
                  <div className="text-sm text-foreground mt-1 break-words">“{selectedMessage.server.body}”</div>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[55vh] overflow-auto">
            {!selectedMessage || selectedMessage.receipts.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No per-member receipts recorded for this message.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Member</TableHead>
                    <TableHead className="border-l">Phone: delivered</TableHead>
                    <TableHead>Phone: read</TableHead>
                    <TableHead className="border-l">Server: delivered</TableHead>
                    <TableHead>Server: read</TableHead>
                    <TableHead className="border-l">Agree?</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selectedMessage.receipts.map((r) => {
                    const ps = receiptState(r.phone?.delivered_at ?? null, r.phone?.read_at ?? null);
                    const ss = receiptState(r.server?.delivered_at ?? null, r.server?.read_at ?? null);
                    const agree = ps === ss;
                    return (
                      <TableRow key={r.user_id} className={agree ? "" : "bg-amber-500/5"}>
                        <TableCell className="font-medium">
                          {r.name || (r.user_id === subjectUserId ? "This user" : shortId(r.user_id))}
                        </TableCell>
                        <TableCell className="border-l text-xs">{fmt(r.phone?.delivered_at)}</TableCell>
                        <TableCell className="text-xs">{fmt(r.phone?.read_at)}</TableCell>
                        <TableCell className="border-l text-xs">{fmt(r.server?.delivered_at)}</TableCell>
                        <TableCell className="text-xs">{fmt(r.server?.read_at)}</TableCell>
                        <TableCell className="border-l">
                          {agree ? (
                            <CheckCircle2 className="w-4 h-4 text-green-600" />
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-amber-600">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span className="inline-flex gap-1">
                                <ReceiptStateBadge delivered={r.phone?.delivered_at ?? null} read={r.phone?.read_at ?? null} />
                                <ReceiptStateBadge delivered={r.server?.delivered_at ?? null} read={r.server?.read_at ?? null} />
                              </span>
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
