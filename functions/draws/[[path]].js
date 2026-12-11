// /draws/<program>/ : one program's draws, e.g. /draws/express-entry/ (see _draws_pages.js).
import { serve } from "../_draws_pages.js";
export const onRequest = (context) => {
  const parts = [].concat(context.params.path || []).filter(Boolean);
  return serve(context, parts.length === 1 ? parts[0] : parts.length ? "__none__" : null);
};
