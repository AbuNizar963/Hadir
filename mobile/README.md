# Hadir Android

Hadir remains a web-first PWA. The Android package in `mobile/android` is a separate Trusted Web Activity (TWA) shell, so the existing React frontend, Worker API, D1 database, authentication, notifications, Gemini integration, and service worker remain unchanged.

## Why this exists

Chrome-generated WebAPKs are controlled by Chrome's Android WebAPK runtime. The Android package in this directory is built as a real Android application instead, with an explicit `targetSdk 36` for Android 16.

## Architecture

- **Web application:** existing Vite/React PWA; no business logic is duplicated.
- **Android shell:** Trusted Web Activity backed by `android-browser-helper`.
- **Production origin:** `https://hadir-9rq.pages.dev/`.
- **Android package ID:** `com.hadir.attendance`.
- **Minimum Android:** API 24 (Android 7.0).
- **Target Android:** API 36 (Android 16).

## iOS installation

This repository does not contain a native Xcode/iOS application. iPhone and iPad users install Hadir from Safari using **Add to Home Screen**; the web app's `apple-touch-icon.png` supplies its home-screen icon. The PWA remains the source of truth for both iOS and Android web installations.

## Android build workflows

Both Android workflows are manual and are restricted to the `main` branch. Neither runs as part of the normal frontend/API deployment workflow.

### Validate and build the signed TWA APK

The workflow `.github/workflows/build-android-twa.yml` builds a production-signed APK and uploads it as a GitHub Actions artifact. It:

1. Installs Android 16 SDK / Build Tools and configures JDK 17 and Gradle 8.11.1.
2. Requires the production signing secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD` in the GitHub `production` environment.
3. Restores the keystore to the runner's temporary directory; it does not write the private key into the repository.
4. Verifies that the signing certificate fingerprint matches the live production Digital Asset Links file.
5. Builds and signs the APK, then verifies the APK signature, target SDK, package ID, and TWA manifest components.
6. Uploads `hadir-android-production-twa-api36-apk` as an artifact with a 14-day retention period.

This workflow validates and produces an installable signed APK artifact. It does not create a GitHub Release or publish to the Play Store.

### Publish an Android release

The separate workflow `.github/workflows/build-android-release.yml` is also manually dispatched from `main`. It builds and signs the production APK, creates checksums and release notes, then uses keyless Sigstore signing and GitHub build provenance before publishing a versioned GitHub Release. Its publish job requires write permissions and is an explicit release-publishing operation; do not run it as a routine validation build.

## Digital Asset Links

A production TWA should expose `/.well-known/assetlinks.json` from the same HTTPS origin. The file must contain the final Android package ID and the SHA-256 fingerprint of the certificate that signs the distributed application. The build workflow checks the configured production certificate against the live file before producing the APK.

Do not commit a private signing key or private key password. If the production signing key is rotated, update the live Digital Asset Links fingerprint and the GitHub `production` environment secrets together, then verify the TWA domain association before distributing an APK signed with the new key.

## Important

Do not replace the existing PWA with this Android shell. The shell is an additional distribution channel. The current web application and its deployment remain the source of truth for Hadir's application behavior.
