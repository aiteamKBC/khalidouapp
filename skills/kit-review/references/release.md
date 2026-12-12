# Release readiness and operational lens

Read only when release readiness or operational changes are in scope. Review,
commit, PR, merge, publication and deployment remain separate actions; use the
user's existing authorization and actual repository workflow.

1. Confirm the requested source, target environment, build/installer scope and
   rollback/recovery method. Inspect the final diff, including configuration and
   migrations; do not broaden the release from web UI to a desktop installer.
2. Run/verify the repository's mandatory quality and CI gates on that final source.
   A stale report, unavailable required runner, failed check or untested critical
   path cannot become a release pass. Code review comments are not test results.
3. For requested live writes/migrations, understand existing rows, compatibility,
   transaction boundaries and backup/recovery evidence. Do not reset live data.
4. Check relevant build/configuration/secret handling, dependency changes, health
   checks and observability. Exercise a bounded post-deploy smoke scenario if
   deployment is authorized; don't imply a production check ran from local output.
5. Preserve published Git history and use the established deployment/update tools.
   Browser download availability is not device installation evidence. Test-fixture
   load results are not a production capacity guarantee.

Keep unresolved findings and rollout constraints visible. READY_FOR_REQUESTED_RELEASE
means the stated source satisfies the requested, documented release criteria;
it is not a command to deploy, waive an existing check, or certify universal safety.
