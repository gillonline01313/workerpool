# Daily job alerts

The four board domains use one opt-in per seeker account. A new subscription needs email confirmation within 24 hours. An applicant can cancel from the board or from a link in each digest. Saved and recent jobs stay in the browser.

## Deployment

1. Set the same private JOB_ALERT_SECRET on Cloudflare Pages and workerpool-cron. Keep this value out of the repository.
2. Build with node deploy/build.mjs and deploy the updated cron/dist/worker.js to the existing workerpool-cron Worker. The existing three-hour timer checks for due subscriptions. A run processes ten subscriptions and each digest shows up to ten new matches. Monitor backlog before exceeding 80 subscriptions per day.
3. On Pages verify the existing RESEND_API_KEY and sender. Set JOB_ALERT_ADDRESS to the approved public business mailing address only when ready to enable signups. Removing this address stops new subscriptions and outgoing digests. Keep the unsubscribe endpoint available.
4. Test with an owned inbox. Confirm a subscription, check the next matching digest and unsubscribe. Do not enroll existing accounts automatically.

## Listings

The Job Network admin Jobs table allows Standard, Featured or Sponsored placement per listing. Promoted ads appear first within matching results until the ad ends or placement is reset. No new checkout charge is applied. Employer dashboards report recorded page views and distinct browser identifiers, which are approximate and may include repeat visits or automated traffic.
