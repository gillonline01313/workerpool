import { explore } from "../_explorer.js";

export async function onRequestGet({env,request}) {
  const headers={"cache-control":"no-store","x-robots-tag":"noindex"};
  try {
    const result=await explore(env,new URL(request.url).searchParams);
    return Response.json(result,{headers});
  } catch (err) {
    const invalid=err instanceof RangeError;
    return Response.json({error:invalid?"Invalid search filters.":"Directory temporarily unavailable."},
      {status:invalid?400:503,headers});
  }
}
