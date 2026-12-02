import { useCallback, useEffect, useRef, useState } from "react";

import { LeaseState, type Lease } from "../gen/antinode/trial/v1/session_pb.js";
import { api, setLeaseId } from "./client.js";

export interface Control {
  /** True while this screen holds the control lease. */
  held: boolean;
  /** Who holds it when another client does. */
  holder: string;
  takeOver: () => Promise<void>;
}

const CLIENT_NAME = "Rig UI";

/**
 * Takes the control lease and renews it. If renewals stop (the UI crashes or
 * loses the network), the backend pauses stimulation on its own.
 */
export function useControlLease(): Control {
  const [lease, setLease] = useState<Lease | null>(null);
  const current = useRef<Lease | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const adopt = useCallback((next: Lease) => {
    current.current = next;
    setLease(next);
    setLeaseId(next.state === LeaseState.HELD ? next.leaseId : "");
    clearTimeout(timer.current);
    const interval = next.renewIntervalMs || 1000;
    timer.current = setTimeout(async () => {
      try {
        const id = next.state === LeaseState.HELD ? next.leaseId : "";
        const r = id
          ? await api.session.renewControl({ leaseId: id })
          : await api.session.acquireControl({ clientName: CLIENT_NAME });
        if (r.lease) adopt(r.lease);
      } catch {
        adopt(next); // backend unreachable: keep trying at the same interval
      }
    }, next.state === LeaseState.HELD ? interval / 2 : interval * 2);
  }, []);

  const acquire = useCallback(async (takeOver: boolean) => {
    try {
      const r = await api.session.acquireControl({ clientName: CLIENT_NAME, takeOver });
      if (r.lease) adopt(r.lease);
    } catch {
      timer.current = setTimeout(() => void acquire(false), 1000);
    }
  }, [adopt]);

  useEffect(() => {
    void acquire(false);
    const release = () => {
      const id = current.current?.leaseId;
      if (id) void api.session.releaseControl({ leaseId: id });
    };
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    held: lease?.state === LeaseState.HELD,
    holder: lease?.holder ?? "",
    takeOver: () => acquire(true),
  };
}
