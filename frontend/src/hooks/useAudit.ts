import { useCallback, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  startAudit,
  getAuditStatus,
  cancelAudit as cancelAuditApi,
} from "@/lib/api";
import type { AuditRequest } from "@/lib/api";

export function useAudit() {
  const [taskId, setTaskId] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: AuditRequest) => startAudit(payload),
    onSuccess: (data) => {
      setTaskId(data.task_id);
    },
  });

  const query = useQuery({
    queryKey: ["audit", taskId],
    queryFn: () => getAuditStatus(taskId!),
    enabled: !!taskId,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "completed" || status === "failed") {
        return false;
      }
      return 1500;
    },
    refetchIntervalInBackground: true,
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelAuditApi(id),
    onSettled: async () => {
      if (taskId) {
        await query.refetch();
      }
    },
  });

  const {
    mutate: startAuditMutation,
    isPending: isStarting,
    error: startError,
    reset: resetMutation,
  } = mutation;

  const {
    mutate: cancelAuditMutation,
    isPending: isCancelling,
    reset: resetCancel,
  } = cancelMutation;

  const reset = useCallback(() => {
    setTaskId(null);
    resetMutation();
    resetCancel();
  }, [resetMutation, resetCancel]);

  const cancelAudit = useCallback(() => {
    if (!taskId) return;
    cancelAuditMutation(taskId);
  }, [taskId, cancelAuditMutation]);

  return {
    startAudit: startAuditMutation,
    isStarting,
    startError,
    taskId,
    auditStatus: query.data,
    isPolling: query.isFetching,
    reset,
    cancelAudit,
    isCancelling,
  };
}