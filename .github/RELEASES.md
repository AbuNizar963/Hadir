# Verifying Hadir Android releases

New Android releases are signed with Sigstore keyless signing and receive a GitHub build-provenance attestation. These checks do not require a repository secret or a locally stored signing private key.

Download these release assets into the same directory:

- \`app-release.apk\`
- \`SHA256SUMS.txt\`
- \`app-release.apk.sigstore.json\`

## 1. Verify the checksum

\`\`\`bash
sha256sum --check SHA256SUMS.txt
\`\`\`

## 2. Verify the Sigstore signature

Install the official Cosign CLI, then run:

\`\`\`bash
cosign verify-blob \\
  --bundle app-release.apk.sigstore.json \\
  --certificate-identity 'https://github.com/AbuNizar963/Hadir/.github/workflows/build-android-release.yml@refs/heads/main' \\
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \\
  app-release.apk
\`\`\`

The identity is restricted to the repository's Android release workflow on the protected main branch.

## 3. Verify the GitHub provenance attestation

Install a current GitHub CLI with attestation support and run:

\`\`\`bash
gh attestation verify app-release.apk --repo AbuNizar963/Hadir
\`\`\`

A successful verification confirms that GitHub issued an attestation for the artifact from this repository's workflow. Releases published before this signing workflow is merged are not retroactively signed or attested.
