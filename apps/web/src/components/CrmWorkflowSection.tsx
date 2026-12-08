import { useState } from "react";
import { Calendar, CheckCircle2, ClipboardList, MessageSquare, UserCheck } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export const PIPELINE_STAGES = [
  "NEW",
  "ANALYZED",
  "QUALIFIED",
  "CONTACTED",
  "INTERESTED",
  "FOLLOW_UP",
  "PROPOSAL",
  "WON",
  "LOST"
] as const;

export interface CrmBusinessDetail {
  id: string;
  pipelineStage?: string;
  assignedToId?: string | null;
  dataQualityScore?: number;
  leadScore: number;
  followUpTasks?: Array<{
    id: string;
    title: string | null;
    scheduledFor: string;
    status: string;
  }>;
  crmActivities?: Array<{
    id: string;
    type: string;
    summary: string;
    createdAt: string;
  }>;
  messages?: Array<{
    id: string;
    channel: string;
    status: string;
    body: string;
    createdAt: string;
  }>;
}

export interface TeamMemberOption {
  id: string;
  user: { id: string; name: string; email: string };
}

export function CrmWorkflowSection({
  business,
  teamMembers,
  onUpdated
}: {
  business: CrmBusinessDetail;
  teamMembers: TeamMemberOption[];
  onUpdated: () => void;
}) {
  const [stage, setStage] = useState(business.pipelineStage ?? "NEW");
  const [assignedToId, setAssignedToId] = useState(business.assignedToId ?? "");
  const [savingCrm, setSavingCrm] = useState(false);

  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const [followUpTitle, setFollowUpTitle] = useState("");
  const [followUpDate, setFollowUpDate] = useState(() =>
    new Date(Date.now() + 86400_000).toISOString().slice(0, 10)
  );
  const [savingFollowUp, setSavingFollowUp] = useState(false);
  const [crmError, setCrmError] = useState<string | null>(null);

  async function handleSaveCrm() {
    setSavingCrm(true);
    setCrmError(null);
    try {
      await api.patch(`/businesses/${business.id}/crm`, {
        pipelineStage: stage,
        assignedToId: assignedToId || null
      });
      onUpdated();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to update CRM stage";
      setCrmError(msg);
    } finally {
      setSavingCrm(false);
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteText.trim()) return;
    setSavingNote(true);
    setCrmError(null);
    try {
      await api.post(`/businesses/${business.id}/notes`, { note: noteText.trim() });
      setNoteText("");
      onUpdated();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to add note";
      setCrmError(msg);
    } finally {
      setSavingNote(false);
    }
  }

  async function handleScheduleFollowUp(e: React.FormEvent) {
    e.preventDefault();
    if (!followUpTitle.trim() || !followUpDate) return;
    setSavingFollowUp(true);
    setCrmError(null);
    try {
      await api.post(`/businesses/${business.id}/follow-ups`, {
        title: followUpTitle.trim(),
        dueAt: new Date(followUpDate).toISOString(),
        channel: "WHATSAPP"
      });
      setFollowUpTitle("");
      onUpdated();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to schedule follow-up";
      setCrmError(msg);
    } finally {
      setSavingFollowUp(false);
    }
  }

  async function handleCompleteTask(taskId: string) {
    try {
      await api.patch(`/businesses/${business.id}/follow-ups/${taskId}`, {
        status: "COMPLETED"
      });
      onUpdated();
    } catch {
      // Ignore transient errors
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-sky-500" />
          CRM Pipeline &amp; Activity History
        </CardTitle>
        <CardDescription>
          Manage pipeline stage, team assignment, notes, follow-ups, and contact history. Lead
          Score: {business.leadScore}/100 · Data Quality: {business.dataQualityScore ?? "—"}/100
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {crmError && (
          <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {crmError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">Pipeline Stage</label>
            <select
              value={stage}
              onChange={(e) => setStage(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              {PIPELINE_STAGES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">Assigned Team Member</label>
            <select
              value={assignedToId}
              onChange={(e) => setAssignedToId(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="">Unassigned</option>
              {teamMembers.map((tm) => (
                <option key={tm.id} value={tm.id}>
                  {tm.user.name} ({tm.user.email})
                </option>
              ))}
            </select>
          </div>
          <Button type="button" onClick={handleSaveCrm} disabled={savingCrm}>
            {savingCrm ? "Saving..." : "Update CRM Status"}
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
          <form onSubmit={handleAddNote} className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-sky-500" />
              Add CRM Note
            </div>
            <div className="flex gap-2">
              <Input
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Call summary, decision maker interest, etc..."
                className="h-9"
              />
              <Button type="submit" size="sm" disabled={savingNote || !noteText.trim()}>
                {savingNote ? "Saving..." : "Save Note"}
              </Button>
            </div>
          </form>

          <form onSubmit={handleScheduleFollowUp} className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-sky-500" />
              Schedule Follow-Up
            </div>
            <div className="flex flex-wrap gap-2">
              <Input
                value={followUpTitle}
                onChange={(e) => setFollowUpTitle(e.target.value)}
                placeholder="Follow-up action..."
                className="h-9 flex-1 min-w-[160px]"
              />
              <Input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="h-9 w-36"
              />
              <Button
                type="submit"
                size="sm"
                disabled={savingFollowUp || !followUpTitle.trim()}
              >
                {savingFollowUp ? "Saving..." : "Schedule"}
              </Button>
            </div>
          </form>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">Follow-Up Tasks</div>
            {(business.followUpTasks ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">No follow-ups scheduled yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(business.followUpTasks ?? []).map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2.5 py-1.5 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-900">{task.title || "Follow-Up"}</div>
                      <div className="text-slate-500">
                        Due {new Date(task.scheduledFor).toLocaleDateString()} · {task.status}
                      </div>
                    </div>
                    {task.status === "PENDING" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => handleCompleteTask(task.id)}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        Done
                      </Button>
                    ) : (
                      <Badge variant="success">{task.status}</Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <ClipboardList className="h-3.5 w-3.5 text-sky-500" />
              CRM &amp; Contact Activity History
            </div>
            {(business.crmActivities ?? []).length === 0 && (business.messages ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">No activity recorded yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(business.crmActivities ?? []).map((act) => (
                  <div
                    key={act.id}
                    className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                  >
                    <div className="font-medium text-slate-900">
                      [{act.type}] {act.summary}
                    </div>
                    <div className="text-slate-500">
                      {new Date(act.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
