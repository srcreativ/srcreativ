# Firebase Cloud Messaging setup

The Android app registers its FCM token after an administrator signs in. The Cloudflare Worker stores the token per tenant and sends a generic, no-PII notification when a new inquiry is created.

## One-time private configuration

1. Firebase console → **Project settings** → **Service accounts** → **Generate new private key**. Download the JSON file and keep it private.
2. Tell Codex the local path to that file. It will be uploaded only as the Cloudflare Worker secret `FCM_SERVICE_ACCOUNT`; do not commit or paste its contents into chat.
3. The Android `google-services.json` is ignored by Git. The release workflow restores it from the GitHub Actions secret `FIREBASE_GOOGLE_SERVICES_JSON`.

## Verify delivery

1. Install Android `v1.1.5` or later and allow notifications.
2. Sign in as an admin once while online. This registers the device's FCM token with the authenticated Worker endpoint.
3. Submit a website inquiry. A closed app should receive the generic “New SR Studio inquiry” alert within seconds.

If notification delivery is disabled in Android system settings, Firebase cannot display the alert. The existing periodic D1 poll remains a fallback.
