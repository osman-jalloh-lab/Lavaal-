# OS calendar

## Messages and checks

- **Calendar API off or permission not granted:** the connection is kept. Enable the Google Calendar API in the Cloud project that owns the OAuth client and check that Calendar permission was granted.
- **Gmail API off or permission not granted:** the connection is kept. Check the Gmail API and the granted Gmail permissions.
- **Google sign-in expired:** use Reconnect Google and grant the requested permissions. The existing connection is kept until a new exchange succeeds.
- **Google rejected the app's sign-in credentials:** the site owner should check the OAuth client. A temporary unavailable message means to try again later.
- **Calendar not found or not shared:** check the calendar ID and sharing permissions. A rate limit or feed loading error may resolve on a later attempt.

In Google Cloud, publish the OAuth consent app out of Testing to avoid the seven-day refresh-token expiry. At consent, tick all permission boxes, including Calendar. Share a second Google calendar with the connected account so it can read its events.

## Calendar sources

An operator can set up to eight sources in Upstash using its console. For example, use placeholder values like these in the console's command interface:

```text
SET lavaall-os-calendars-v1 '[{"id":"primary","label":"LAVAALL"},{"id":"cal-one@example.invalid","label":"SaloneHire"},{"ics":"https://calendar.example.invalid/feed.ics","label":"Feed"}]'
```

Use actual values only in the operator's store, never in this public repository. Preview uses the `preview:` key prefix. If the list is missing or invalid, the primary calendar labelled LAVAALL is used.

ICS feeds require HTTPS and cannot use private hosts. The fetch follows at most three redirects and accepts at most 1 MB. Parsed events are cached for 12 minutes, with a stale copy available if a later fetch fails. Recurrence rules (RRULE) are not expanded, and attendees are never read.

The access token is cached in memory for up to 50 minutes. The separate `lavaall-os-google-status-v1` key stores the last sanitized error and the last successful calendar fetch time; preview uses the same prefix rule.
