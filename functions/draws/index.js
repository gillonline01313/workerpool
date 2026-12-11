// /draws/ : every program's latest draw. Rendered on the server so search engines can read it (see _draws_pages.js).
import { serve } from "../_draws_pages.js";
export const onRequest = (context) => serve(context, null);
