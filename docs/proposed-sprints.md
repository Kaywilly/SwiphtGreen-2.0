# Proposed Fix & Modification Sprints (Post Go-Live)

## Sprint 1: Admin Console Defensive Rendering & Resilience
- **`renderAdminSlotsList` Guarding:**
  - Add optional chaining and default fallbacks for `cfg?.specs?.panelCount`, `inverterCount`, `battery5kwhCount`, and `battery15kwhCount` so configs without `specs` do not throw a `TypeError`.
  - Wrap each slot record in an individual `try/catch` to isolate malformed rows.
- **`renderAdminApprovalsList` Guarding:**
  - Add optional chaining and fallbacks for `cfg?.specs?.panelCount`, `panelWattage`, `inverterCount`, `inverterModel`, and `cfg?.pricing?.totalCapExNgn`.
  - Wrap each approval record in an individual `try/catch`.
- **`renderAdminConfigsList` Outer `try/catch`:**
  - Add per-row `try/catch` around the client configuration loop to guarantee full fault tolerance across all admin tabs.

## Sprint 2: Cloud Production Automation, Audit-Ready Invoicing & Infrastructure Hardening
- **Verifiable Invoice Generation & Retrieval (Consolidated Option A):**
  - **Immutable Timestamp Persistence:**
    - Persist an explicit `invoicedAt` ISO timestamp in Firestore (`user_configs`) when a configuration transitions to `INVOICED` or is created as a custom quote via `/api/admin/configs/create-custom` or approved via `/api/admin/configs/approve`.
  - **Dual Visual Timestamps on Invoice PDF:**
    - Update `generateInvoicePdf` in `services/emailService.js` to render distinct metadata fields:
      - `Date Issued:` Historical issuance date (`details.invoicedAt || details.createdAt`).
      - `Date Printed / Retrieved:` Exact real-time generation timestamp (`new Date()`).
  - **Embedded PDF Document Properties:**
    - Set standard PDFKit document metadata properties (`Title`, `Author`, `Subject`, `CreationDate` matching `invoicedAt`, `ModDate` matching retrieval time) for compliance inspection in PDF readers.
  - **Staff Direct PDF Download Endpoint:**
    - Create `GET /api/admin/configs/:id/invoice-pdf` with `requireAuth` and staff role verification (`ADMIN`, `SURVEYOR`, `SALES`) to stream the deterministic PDF buffer directly to the browser (`Content-Type: application/pdf`, `Content-Disposition: inline`).
  - **Admin Console Integration:**
    - Add a "View / Download Invoice" button on the Admin Console configuration card to allow 1-click audit retrieval without resending emails to clients.
  - **Audit Integrity Checksum:**
    - Render an audit verification string/checksum in the invoice footer linking the printed artifact directly to the Firestore configuration record.
- **Hourly Administrative Notification & Alerting Automation:**
  - **Hot Inbound Lead Capture (`lead_captured` Event):**
    - **Phone Number Persistence on Auth:** Ensure `/api/auth/verify-otp` extracts `phone` from the pending `otps` record and writes it to the permanent `users` collection upon verification.
    - **Config Save & Quote Event Logging:** In `POST /api/configs/save`, log a `lead_captured` event into `admin_events` whenever a customer saves a design:
      - Include customer name/email, mandatory phone number, hardware specs (panel count, inverter size, battery kWh), and calculated CapEx (₦).
      - Displays formatted in the hourly digest with direct click-to-call phone links for same-day sales outreach and rapid lead nurturing.
    - **Zero Marginal Cost Batching:** Leverages the single consolidated hourly digest email without generating individual per-event transactional emails, keeping operational and Brevo costs flat regardless of traffic volume.
  - **Admin Hourly Digest Cron Pipeline:**
    - Wire and verify `POST /api/cron/admin-hourly-digest` triggered on schedule.
    - Aggregates all unemailed administrative events from the `admin_events` collection (hot inbound leads, pending proposal approvals, survey booking alerts, and email delivery failures) into a single unified HTML digest email.
    - Sends to configured staff recipient `GIFT_POWER_NOTIFY_EMAIL` (defaulting to `swiphtgreen@gmail.com`).
    - Flags processed events as `emailed: true` to prevent duplicate notifications.
- **Environment Variables on Cloud Run:**
  - Add `CRON_SECRET` to `.env.yaml` and Cloud Run revision environment to secure all incoming cron endpoints against unauthorized execution via `X-Cron-Secret`.
  - Add `GIFT_POWER_NOTIFY_EMAIL` to Cloud Run environment.
- **Cloud Scheduler Jobs (`europe-west1`):**
  - Job 1: `hourly-admin-digest` $\rightarrow$ `POST https://swiphtgreen.com/api/cron/admin-hourly-digest` (Cron: `0 * * * *`, every hour on minute 0) with header `X-Cron-Secret: <CRON_SECRET>`.
  - Job 2: `daily-rsvp-sync` $\rightarrow$ `POST https://swiphtgreen.com/api/cron/rsvp-sync` (Cron: `0 7 * * *` UTC / 08:00 WAT) with header `X-Cron-Secret: <CRON_SECRET>`.
- **Firestore Disaster Recovery:**
  - Enable Point-in-Time Recovery (PITR) on `projects/swiphtgreen-prod/databases/(default)`.
  - Set up automated daily backup schedule via `gcloud firestore backups schedules create`.

## Sprint 3: Gift Power Historical Lead Status Verification
- Run read-only verification on live Firestore `gift_power_submissions` collection to determine if any legacy status values (`new`, `contacted`, `completed`) exist that need migration to the 6-stage pipeline (`prospect`, `nurturing`, `committed_to_pay`, `part_paid`, `closed_won`, `closed_lost`).
- If required, execute `node scripts/migrateGiftPowerStatuses.js` with live service account credentials.
