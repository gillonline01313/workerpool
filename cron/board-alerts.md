# Daily job alerts

The four board domains use one opt-in per seeker account. A new subscription needs email confirmation within 24 hours. An applicant can cancel from the board or from a link in each digest. Saved and recent jobs stay in the browser.

## Deployment

Pages runs due work in the background when scheduled flight or eSign requests arrive at workerpool.ca. A D1 lock limits wakeups to once per five minutes. Each run checks up to ten due accounts and each email contains up to ten matching standard listings. Monitor the queue if scheduled runs are delayed. The optional dedicated cron Worker still uses JOB_ALERT_SECRET for authenticated calls.

Set JOB_ALERT_ADDRESS and RESEND_API_KEY on Pages to enable confirmed alert subscriptions. Redeploy after changes. Removing JOB_ALERT_ADDRESS pauses delivery while preserving unsubscribe functionality. If configured, JOB_ALERT_TEST_TO allows a single test to a fixed recipient through the Jobs For All board. The database permits only one send attempt. Remove the variable after testing.

## Listings

The Job Network admin Jobs table allows Standard, Featured or Sponsored placement per listing. Promoted ads appear first within matching results until the ad ends or placement is reset. No new checkout charge is applied. Employer dashboards report recorded page views and distinct browser identifiers, which are approximate and may include repeat visits or automated traffic.
