// Shared by the WorkerPool homepage and the job posting desk.
export function posterForm(root, create, onSuccess) {
  const email = root.querySelector("#e-email")?.value || "";
  root.innerHTML = `<form class="auth" id="empAuth" method="post">
    <h3 id="posterTitle">${create ? "Create an employer account" : "Employer sign in"}</h3>
    <p class="meta">One account for WorkerPool and all four job boards.</p>
    <div class="form-grid">
      ${create ? '<label>Name<input name="name" id="e-name" autocomplete="name" required></label>' : ""}
      <label>Email address${create ? "" : " (username)"}<input name="email" id="e-email" type="email" autocomplete="username" required></label>
      ${create ? '<label>Phone (optional)<input name="phone" id="e-phone" autocomplete="tel" type="tel"></label>' : ""}
      <label>Password<input name="password" id="e-pass" type="password" autocomplete="${create ? "new-password" : "current-password"}" ${create ? 'minlength="8" placeholder="At least 8 characters"' : ""} required></label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn" type="submit" id="${create?"e-up":"e-in"}">${create?"Create account":"Sign in"}</button>
      <button class="ghost" type="button" id="e-switch">${create?"Sign in":"Sign up"}</button>
      ${create ? "" : '<button class="ghost" type="button" id="e-forgot">Forgot password?</button>'}
    </div>
    <p class="msg" role="status" id="e-msg"></p>
  </form>`;
  const form = root.querySelector("form");
  form.elements.email.value = email;
  const msg = form.querySelector("#e-msg");
  form.querySelector("#e-switch").onclick = () => {
    posterForm(root,!create,onSuccess);
    root.querySelector("input").focus();
  };
  async function send(action, data) {
    msg.textContent = "Please wait…";
    form.querySelectorAll("button").forEach(b=>b.disabled=true);
    try {
      const res = await fetch("/api/jobs/employer/"+action, {
        method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(data)
      });
      const result = await res.json();
      if (!res.ok || !result.ok) throw Error(result.error || "Please try again.");
      if (action === "forgot") msg.textContent = "If this email has an account, check your inbox and spam folder for a reset link.";
      else await onSuccess(result.employer);
    } catch (e) { msg.textContent = e.message; }
    finally { form.querySelectorAll("button").forEach(b=>b.disabled=false); }
  }
  form.onsubmit = e => {
    e.preventDefault();
    send(create?"signup":"login",Object.fromEntries(new FormData(form)));
  };
  if (!create) form.querySelector("#e-forgot").onclick = () => {
    if (form.elements.email.reportValidity()) send("forgot",{email:form.elements.email.value,return_path:location.pathname==="/" ? "/job-network/" : location.pathname});
  };
}
