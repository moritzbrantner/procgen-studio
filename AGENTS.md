# AGENTS.md

## Scope and ownership

ProcGen Studio owns workflow authoring integration, project adapters, batch controls, comparison and inspection. Preserve the boundaries in README.md: Workflow Editor owns DAG authoring/persistence, Workflow Runner executes workflows, producers (including Asset Tooling) own generation algorithms and geometry validation, consumers own gameplay and placement, and Production Studio owns approval. Read applicable producer instructions before working across a boundary. Reuse existing code and installed conventions; do not install or regenerate conventions unless the owner requests it.

## Shared world building knowledge

For work spanning producers, Studio, rendering or gameplay, consult the
[field guide](docs/domain/world-building.md) or search with `bun run guide "normal maps"`.
When a workflow changes or a recurring defect is explained, update the relevant
topic with the decision, the owning source and a reproducible check. Keep
implementation details in the owning repository. Use `bun run guide --check`
when Asset Tooling, Render Engine and Worldgen are checked out beside Studio.

## Capability-first experiment (owner directive, 2026-12-11)

For procedural generation, authoring and inspection capabilities in this repository, the following is a mandatory local exception to the personal work-loop's happy-path verification default. It does not change the global loop, worker allocation, issue selection, merge gates or other repositories' policy.

- **One observable capability per issue.** State the actual entry point, input, expected output/effect, specific acceptance checks, at least one meaningful counterexample where applicable, and explicit non-goals. Keep the approved slice complete and small. Do not satisfy a larger scope with a self-selected MVP.
- **Evidence before completion.** Reuse the smallest existing test path. Establish the baseline against the specified acceptance case before changing implementation; if already correct, add missing regression coverage without inventing a code change. For a requested new capability, demonstrate a failing baseline or explain why one cannot be executed. A regression-only issue is a complete deliverable when its explicitly requested tests and validation run; it is not a placeholder for an implementation issue.
- **Exercise the actual path.** For producer integration claims, run the real adapter and canonical producer, not a mock, synthetic receipt, copied generator, canned output or a second implementation. Unit tests may isolate their stated boundary; do not call them end-to-end evidence. Avoid new test infrastructure unless the existing path cannot support the stated check.
- **Measure semantics, not just success.** Compare actual plan/module transforms, geometry, material selection or other relevant output fields. Verify both repeatability at identical inputs and intended variation when inputs change. Distinct filenames, IDs, timestamps, receipts or colors do not prove architectural diversity. Do not require variation from an intentionally fixed parameter or authored preset.
- **Independent checks and negative controls.** Use specification-derived expectations or existing independent geometry/reference checks, rather than asking the generator to certify itself. Demonstrate that the check detects a relevant deliberately wrong result (e.g. missing wall, duplicate floor tile, ignored parameter) without corrupting real assets. Keep producer validators in the producer; Studio may invoke them. Do not claim a separate test author or independent agent was used if it was not.
- **Completion gates.** Execute the named acceptance check with its real prerequisites and applicable repository-required tests/CI. A skipped test, missing executable, empty test selection, mocked integration, or unexecuted visual/mesh check is not a pass. Obtain ordinary prerequisites; if a required check cannot run, report the exact blocker and keep the issue open. Do not weaken assertions, change fixtures to accept incorrect behavior, or bypass required CI to close an issue.
- **Reviewable evidence.** In the existing PR body/handoff record baseline revision and result, tested inputs/coverage, exact commands, final result and negative-control evidence, producer revision where applicable, and unverified checks. Include actual artifact/viewer evidence and a screenshot for affected frontend/visual behavior when tooling permits. Distinguish plan, mesh, rendered appearance and gameplay validation. Use `Closes #N` only when the issue's entire acceptance contract is met; otherwise use `Refs #N` and state what remains.

## Permissions and early pictures (owner directive, 2026-12-22)

- **Merge your own pull requests** once their required CI is green and their evidence is in the body. This covers this repository and the Asset Tooling work it needs.
- **Ask first before anything that republishes a kit** or another asset that games download, before changing game authority, and before touching a checkout, branch or program you did not create. Say which release changes and who downloads it. In Asset Tooling, merging a change to a kit's build or its inputs republishes that kit.
- **Show a picture early.** For work whose result is seen, render it in its real consumer (for a kit, Worldgen) as soon as there is something to see, before the long checks and before the last step. Put old and new side by side from the same camera, in the same scene with its neighbours, and look at the neighbours too: a new piece can change how the others are drawn. Save it to `artifacts/screenshots/` and name it in the report.
- A picture is evidence of looks only. It does not replace a measured check, and a passing check does not replace the picture.

## Practical constraints

Use Bun and the existing project test paths; the Outpost plan-only path does not need Blender. Real integration tests use the producers pinned in `producers.json` and fetched by `bun run producers`. Preserve the cheap hosted unit-test path; make required real integration checks explicit and non-skipping when invoked. Do not introduce a parallel test runner, orchestrator, queue, status label, approval service or publishing workflow for this experiment. Keep asset generation disposable; do not publish assets or change game authority as part of test-only work.

Evaluate the first six capability-first issues using their existing PR evidence: which specified checks actually executed, which negative controls detected incorrect output, which defects escaped the initial implementation, and which attempts were blocked or required rework. Report available usage/timing evidence only; do not create a telemetry system or claim causal improvement without a comparable baseline.

## Design for reuse from the start

Build reusable solutions by default, even when the request names only one example. Before implementing, identify the underlying problem and a materially different next use case. Design the first implementation so both use the same entry point, core logic and validation. Reuse existing tools and contracts. Keep case-specific choices in data, configuration or small, replaceable strategies. Adding a related case should not require copying the workflow or rebuilding its foundations.

Exercise the shared path on both cases where feasible, document how to extend it and state any unverified limits. Avoid speculative frameworks. Only deliver a one-off, proof of concept or minimal prototype when the owner explicitly requests that scope.

## Production broadleaf trees

Use the [production foliage workflow](projects/foliage/README.md#build-and-compare-production-broadleaf-trees)
for future game trees. Keep Asset Tooling's MTree connected forks and folded
sprays as the default. The build grows custom recipes (`--recipe`) with
MTree too and takes no flag for it. Compare the delivered levels, bare
branches and trunk hull with the saved tree graph.
