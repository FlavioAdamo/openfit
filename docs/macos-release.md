# Building a signed, notarized macOS DMG

Run these on a Mac. Signing and notarizing cannot be done from Linux.

## One-time setup

1. In Xcode (Settings > Accounts) or at developer.apple.com, create a **Developer ID Application** certificate and install it in your login Keychain. Confirm with `security find-identity -v -p codesigning`; you should see "Developer ID Application: Your Name (TEAMID)".
2. Create an app-specific password at account.apple.com (Sign-In and Security > App-Specific Passwords).
3. Find your Team ID at developer.apple.com/account (Membership details).

## Build

```sh
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
export APPLE_TEAM_ID="ABCDE12345"
npm ci
npm run dist:mac
```

The DMG and ZIP appear in `release/`. Notarization usually takes a few minutes. electron-builder signs with the Developer ID certificate it finds in the Keychain, enables the hardened runtime, submits the app to Apple, and staples the ticket.

Alternative to the Apple ID variables: set `APPLE_API_KEY` (path to the .p8 file), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

## Check the result

```sh
spctl -a -vvv -t install release/OpenFit-*.dmg
xcrun stapler validate release/OpenFit-*.dmg
```

Both should report accepted / validated.
