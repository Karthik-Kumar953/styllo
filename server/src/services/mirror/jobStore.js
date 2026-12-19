/**
 * In-memory job guard for Mirror (single-process demo server).
 *
 * - One render at a time.
 * - The same request key returns the same job (in flight or finished), so a
 *   double click, a retry after a client timeout or a refresh never pays twice.
 * - Failures are remembered under their key: retrying needs a deliberate new key.
 * - Live provider calls are counted against a hard cap.
 * - Results are dropped after 15 minutes. Nothing is written to disk.
 */

const TTL_MS = 15 * 60 * 1000;
const MAX_JOBS = 50;

function createJobStore() {
  const jobs = new Map(); // requestKey -> job
  let liveCallsUsed = 0;

  function purge(now = Date.now()) {
    for (const [key, job] of jobs) {
      if (job.state !== "processing" && now - job.createdAt > TTL_MS) jobs.delete(key);
    }
    while (jobs.size > MAX_JOBS) {
      const oldest = [...jobs.entries()].find(([, job]) => job.state !== "processing");
      if (!oldest) break;
      jobs.delete(oldest[0]);
    }
  }

  function active() {
    for (const job of jobs.values()) if (job.state === "processing") return job;
    return null;
  }

  /**
   * Run `work` once for `key`. Returns { job, reused }.
   * Throws { code: "busy" } if a different job is in flight.
   */
  function runOnce(key, work, { countsAsLiveCall, liveCallCost = 1 }) {
    purge();
    const existing = jobs.get(key);
    if (existing) return { job: existing, reused: true };
    const running = active();
    if (running) {
      const err = new Error("Another preview is being generated. Wait for it to finish.");
      err.code = "busy";
      throw err;
    }
    const job = {
      id: `job_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      key,
      state: "processing",
      createdAt: Date.now(),
      result: null,
      error: null,
    };
    if (countsAsLiveCall) liveCallsUsed += Math.max(1, liveCallCost); // counted when sent, even if it fails; a multi-call job counts every call
    job.promise = Promise.resolve()
      .then(work)
      .then(
        (result) => {
          job.state = "ready";
          job.result = result;
          return job;
        },
        (error) => {
          job.state = "failed";
          job.error = error;
          return job;
        },
      );
    jobs.set(key, job);
    return { job, reused: false };
  }

  return {
    runOnce,
    /** True while a render is in flight (callers that charge for a job check this before holding credits). */
    isBusy: () => Boolean(active()),
    liveCallsUsed: () => liveCallsUsed,
    has: (key) => jobs.has(key),
    discard: (key) => {
      const job = jobs.get(key);
      if (job && job.state !== "processing") jobs.delete(key);
    },
    size: () => jobs.size,
  };
}

module.exports = { createJobStore, TTL_MS };
