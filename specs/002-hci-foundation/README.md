# HCI foundation and access

The workspace selector opens the existing **HR Manager** or **Human Capital Intelligence**. HCI remains inside the existing authenticated application and company. It uses the original logo and English interface; employee names and source wording retain their original script.

The overview requests only the HCI access context. Opening a section requests its bounded first page. Department choices are searched and paged only when opened; the application does not preload the employee roster, question bank or assessor material.

An actual super-admin owner manages HCI access at `/hci/access`. Existing People view/manage capabilities supply the ordinary profile/department defaults. Content editing, publishing and assessor privileges require explicit HCI grants; broad HR permissions do not grant these. Existing company/team scope continues to apply independently. Manage requires the corresponding View permissions; assessor management also requires Content manage. The API enforces these dependencies and every object boundary.

Departments are entered manually, with uniqueness within the company. Archive keeps existing assignments readable and prevents new assignment to an archived department. Revision conflicts require loading the latest record instead of overwriting another editor.

The client partitions data by company, subject, authentication generation and effective HCI capabilities/team scope. Obsolete requests and actions are discarded after account changes. Context revalidation changes the resource namespace when permissions change. The server checks current authority on every request; the UI is not a substitute for server authorization or an instantaneous permission-revocation broadcast.

An already mounted editor survives a transient revalidation failure in the same scoped record, with an explicit refresh warning/retry. Initial failures and authoritative access denials still block data. This keeps unsaved work without labelling cached content as freshly verified.

Assessment delivery, surveys, attempts and scoring execution are not enabled by these three kits. No desktop tracking or payroll behavior changes.
