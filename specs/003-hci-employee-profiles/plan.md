# Plan — 003-hci-employee-profiles

1. Inspect existing identities, scopes, permissions, model/migration and feature-adapter conventions.
2. Implement the smallest additive domain/schema/service/API slice for this kit, including authorization before data access and bounded SQL.
3. Use Lovable only for reusable presentation; independently review its diff and integrate with the actual host contracts. No private source/employee/assessor data is sent.
4. Add focused contract/regression checks from the acceptance criteria, then verify migrations and assembled UI/API on the approved disposable fixture.
5. Run scoped Kit Review and record evidence/limitations; resolve actual findings. Publish the three-kit batch only after the final exact-source release gate.

Dependencies: kit 002 precedes 003/004; existing admin identity and HR employee records remain authoritative. Shared UI uses the approved workspace shell. Collection and scoring execution remain future scope.
