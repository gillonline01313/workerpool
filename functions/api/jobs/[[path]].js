// /api/jobs/* — seekers, employers, the checklist, checkout and the admin Job Network tab.
import { handleJobs, fail } from "../../_jobs.js";

export async function onRequest(context) {
  try {
    if (!context.env.DB) return fail("Database not connected.", 503);
    return await handleJobs(context.request, context.env, context);
  } catch (e) {
    return fail(e.status === 503 ? "Database not connected." : "Something went wrong. Try again.", e.status || 500);
  }
}
