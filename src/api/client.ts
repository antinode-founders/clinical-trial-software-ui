// One transport and one client per service. The UI talks to "a backend": the
// same code runs against the rig and the simulator.
import { createClient, type Interceptor } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";

import { CheckService } from "../gen/antinode/trial/v1/checks_pb.js";
import { ProgramService, StimulationService } from "../gen/antinode/trial/v1/control_pb.js";
import { DataService } from "../gen/antinode/trial/v1/data_pb.js";
import { SessionService } from "../gen/antinode/trial/v1/session_pb.js";

export const LEASE_HEADER = "x-control-lease";

let leaseId = "";

/** Set by the lease hook; sent on every call so control calls are accepted. */
export function setLeaseId(id: string): void {
  leaseId = id;
}

const withLease: Interceptor = (next) => async (req) => {
  if (leaseId) req.header.set(LEASE_HEADER, leaseId);
  return next(req);
};

const transport = createConnectTransport({
  // Same origin by default: the dev server forwards API paths to the backend.
  baseUrl: import.meta.env.VITE_BACKEND_URL ?? window.location.origin,
  useBinaryFormat: true,
  interceptors: [withLease],
});

export const api = {
  session: createClient(SessionService, transport),
  program: createClient(ProgramService, transport),
  stimulation: createClient(StimulationService, transport),
  data: createClient(DataService, transport),
  checks: createClient(CheckService, transport),
};
