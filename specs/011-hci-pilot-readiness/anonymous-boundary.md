# Anonymous collection boundary — design prerequisites

Status: NOT IMPLEMENTED / NOT VERIFIED. Ordinary employee attempts are intentionally not used as an anonymous collector. No anonymous service endpoint or security certification is claimed.

The owner has been asked whether respondents can use a device outside desktop tracking. That answer determines the capture environment; it does not by itself establish anonymity.

Before implementation/release, approve the threat model and collection protocol: eligibility without a linkable response credential; duplicate/replay control; identity/session/telemetry and proxy/application/network log isolation; no employee/device/IP/exact-time linkage; durable collection and timing/batch protection; independently verified capture exclusion or an untracked environment; fixed safe aggregate releases and no raw manager export. Cohort reminders cannot identify individual nonresponders. Small, complementary and repeated/overlapping releases must not reveal an individual.

Supported protocol/library candidates require a separate applicability review. [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html) defines blind RSA signatures and standard RSA-PSS verification; [RFC 9578](https://datatracker.ietf.org/doc/html/rfc9578) defines Privacy Pass issuance variants. [Cloudflare blindrsa-ts](https://github.com/cloudflare/blindrsa-ts) documents a WebCrypto-based implementation and runtime-specific limitations. None of these alone solves screen capture, traffic correlation, issuer/collector separation or safe analytics. No custom cryptography, dependency or external service has been added under an assumption of anonymity.

Private clinical resources identified in the career/inclusion addendum remain outside questionnaire/profile/analytics storage. Do not turn them into onboarding tasks or track their use. An actual care/governance workflow is required for any permitted well-being processing.
