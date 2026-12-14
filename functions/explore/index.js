import { directory, explore } from "../_explorer.js";

export async function onRequestGet({env,request}) {
  const params=new URL(request.url).searchParams;
  if (params.get("kind")==="tools") return Response.redirect(new URL("/tools/",request.url),302);
  // Study programs aren't listed publicly any more: students send their profile and a consultant replies within 1 working hour.
  if (params.get("kind")==="study") return Response.redirect(new URL("/student-pool/",request.url),301);
  try {
    const data=await explore(env,params);
    return new Response(directory(data,params),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"strict-origin-when-cross-origin"}});
  } catch(err) {
    const invalid=err instanceof RangeError;
    return new Response(invalid?"Invalid filters. Please return to /explore/ to search again.":"Search is temporarily unavailable. Please try again later.",{status:invalid?400:503});
  }
}
