# EXP-06 — Persistent bounded fictional query authoring

Issue [#155](https://github.com/infoconex/analytics-dashboard/issues/155). Integration target: `experiment/dashboard-filtering` only. Baseline `ee2d1f7cdb5faaf70db9354ea8caa3995d846159` (CI #466, CodeQL #468).

## Decision and scope

Extend the existing DashboardWidget with an optional bounded queryDefinition. The reserved datasetKey fictionalQuery and metricKey/dimensionKey query identify the variant; these keys are not mappings to an aggregate sample. The actual semantic dataset, grouping, aggregation and approved measure are in the nested definition. Only the EXP-05 bar/count/sum shapes are allowed. Existing commerce/channels samples remain separate and retain their existing semantics. The legacy dataset tables have no query-variant sample rows or measures. The UX-13 fixture manifest records the changed source hash, not changed fixture records.

Both dashboard widgets and reusable templates already persist complete JSON; no schema migration is required. Null/absent query definitions preserve legacy serialization. The existing dashboard and library services retain authorization and optimistic revision checks. A library template remains an independent snapshot; copy, duplicate, undo, dirty detection, save review and conflict comparison include the query shape.

The existing visualization editor exposes an opt-in raw-record mode and approved options. Rendering uses the same fictional evaluator as EXP-05. Each saved card is evaluated independently, including multiple cards with different shapes over the same dataset. Typed filter selections and resolved UTC reporting range live in DashboardConsumer memory and were passed to both temporary previews and saved cards in EXP-06. Since EXP-07 retired the temporary consumer preview layer, these selections apply only to actual compatible saved query-backed cards in the consumer viewer. Compatible selections apply before aggregation. Unmapped/incompatible filters and undated ranges are explained. Unsupported saved definitions render unavailable instead of falling back to legacy data. Editing and draft preview display unfiltered fictional shapes. Leaving saved-dashboard viewing resets both experimental selections when their controls unmount, preventing hidden stale filtering on return. Legacy month/channel controls remain separate.

## Security boundary

The server validates both write paths against a fixed semantic allowlist and translates the approved shape to the existing QueryRequest/QueryShapeValidator for validation only. No connection ID, physical fields, arbitrary query syntax, persisted consumer filters, customer catalog registration, query endpoint, execution or provider access is introduced. Existing customer execution gates are unchanged. The nested contract rejects unmapped JSON members. The fixture metadata is duplicated on server and client deliberately for this bounded experiment; issue #159 adds a test-only parity contract exercised by both independent validators. A future trusted shared dataset metadata contract must eliminate runtime duplication before expanded semantic datasets, broader authoring or customer-backed execution.

## Deferred

Additional chart types, query complexity, real data, independently saved filter presets, live references, and integration of experimental filter scope into shared-insight snapshots are outside this increment. Temporary EXP-04/05 consumer previews were retired in EXP-07 after persistent query-backed cards became available. Existing Explore authoring remains aggregate-sample-only.

## Verification

[PR #156](https://github.com/infoconex/analytics-dashboard/pull/156) passed exact-head [CI #468](https://github.com/infoconex/analytics-dashboard/actions/runs/45902561594) and [CodeQL #470](https://github.com/infoconex/analytics-dashboard/actions/runs/45902561603) at `e1c1d84ca83e01a4a5cb6c54520223576acd1a54`. The initial implementation also passed CI #467 / CodeQL #469; review identified an edit-transition stale calendar issue, corrected before merge with a browser regression and HTTP persistence / unknown-member rejection coverage. Squash-merged only into the experimental branch at `570aa1aaa6d5137466a0d548d168a86f6693f6c9`. Exact integrated [CI #469](https://github.com/infoconex/analytics-dashboard/actions/runs/45903841780) and [CodeQL #471](https://github.com/infoconex/analytics-dashboard/actions/runs/45903841760) passed: 182 backend tests, 211 frontend tests, 222 browser tests (six shards, inventory verified), provider conformance, fictional fixture guards, Compose integration, and both CodeQL languages.

All five EXP-06 screenshot states (1440, 768, 390, 320 px and forced colors) were individually inspected on the initial PR. On the corrected PR, the five downloaded attachments were hash-verified; four matched the reviewed originals and the changed 320 px screenshot was individually reviewed. Integrated CI retained all five screenshots with the same SHA-256 digests as the corrected PR (shard 2 artifact 15156718341); attachment references verified by CI. No additional visual changes identified. Main remains at `4ef243a60748a694afd6e52e192dc273e99565fb`.

 Tests cover persistence, rejected shapes, authorization/revisions, query-only change detection, independent copies, shared context, and browser authoring/reload/filter behavior.
