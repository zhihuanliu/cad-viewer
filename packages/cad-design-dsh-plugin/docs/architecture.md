# ET CAD 1.11.1 | Design, integration and operating guide

## Drawing workbench

Register one main panel and one sidebar launcher. The selected DSH session supplies the embedded conversation and draft. The viewer keeps its document manager mounted when the mode changes. The standalone review prototype owns a different store and host registration. Importing its entry point would introduce competing routes, tool registrations and document identities. Keep the workbench inside ET and reuse the existing vault, worker, viewer and conversation services.

A review is metadata on one read-only ET snapshot. The built-in worker compares exact 3D endpoints independent of order, or exact center, normal and radius on the same layer. Only top-level model-space lines and circles contribute to coverage. A grouped finding counts once. Groups beyond 500 or larger than 256 objects are counted as omitted. Never infer passes. Skill batches carry at most 50 findings, each with a basis and at least one location. The worker resolves the object extents before committing. Content IDs deduplicate retries. The snapshot holds at most 1000 findings and accepts skill updates up to 2 MiB. A new review starts a fresh snapshot. Previous standalone findings are not imported.

A user-sent `cad-review/v1` reference binds the turn. `et_cad_get_context` returns the version, fingerprint and selected evidence. In a whole-review turn the primary agent can append findings and request focus using `et_cad_review_publish` and `et_cad_review_locate`. Follow-up questions may focus an existing result but cannot publish. A supplied WCS region must intersect a known object extent in the snapshot. Both tools require workspace write access but cannot edit geometry. Dispose or supersede the turn to revoke it. Viewport markers are DOM overlays and never enter export, undo or selection history.

## What a designer can trust

Use the sidebar for a drawing review, for a small explicit change set or to hand off a subset of a drawing. Retain the incoming file as the engineering record. A DWG opens through a converter. Editable snapshots, saved derivatives and split outputs are DXF. The workflow makes no claim of lossless DWG round trips, associative feature editing, title-block compliance or automatic approval for machining.

A practical pilot is a plate with four circles, a title block, a border and a locked construction layer. Establish the drawing units and the model-space coordinate system first. Ask for the circle counts by diameter, then inspect the centers and the dimension text. A pair of concentric circles might describe a counterbore, a bearing or a detail view. Four circles alone cannot establish four drilled holes. A human decides what the geometry represents.

| Designer's job             | What the implementation does                                                                           | Check before release                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Open an unfamiliar drawing | Read an attachment or authorized workspace file, load local fonts and render the active layout         | Resolve missing references, fonts, SHX, scale and layout. Compare the original                       |
| Check repeated parts       | Aggregate top-level block references by name or circles by diameter in the geometry worker             | Nested instances, arrays, variants, suppressed components and supplier metadata need separate review |
| Check a pattern            | Return WCS center distance for a circle pair and length, area or point distance for supported geometry | Confirm units and elevation. A 3D distance can differ from projected pitch                           |
| Revise a detail            | Share stable IDs or WCS selection, simulate typed edits, inspect groups, adopt and save                | Verify layers, object ownership, linked dimensions, datum references and clearances                  |
| Issue individual drawings  | Run a bounded rectangle extraction or analyze a whole drawing before keyword extraction                | Inspect cross-boundary objects, omitted geometry, labels and each output file                        |

## Architecture and responsibilities

The project stays a prebuilt Flash Host extension. No separate HTTP service, external Python service, database or model key is required by this bundle. The model and identity are supplied by DSH and Flash. A general command interpreter exposed to the model would make version binding and permission checks difficult. Instead the agent requests a named operation. The Host chooses the task snapshot, interprets the request and limits its effects.

```mermaid
flowchart TD
  A["Flash chat and sidebar"] --> B["Viewer iframe"]
  B --> C["CAD document and undo stack"]
  B --> D["Host drawing routes"]
  E["DSH agent"] --> F["Seven scoped tools"]
  F --> G["Turn and permission checks"]
  G --> H["Geometry worker"]
  G --> I["Python skill runner"]
  G --> D
  D --> J["Workspace version vault"]
  I --> K["Separate DXF files and previews"]
```

| Source                                     | Responsibility                                                                      | Important constraint                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| package.json, cordis.patch.yml             | Metadata, tool access, sidebar injection, fixed published file list                 | pluginVersion is independent of the shared workspace version                 |
| client.ts, client/DrawingPanel.ts          | Host integration, file and quote events, conversation context                       | Do not accept model-supplied file paths as drawing identity                  |
| viewer/main.ts, open.ts, frame-guard.ts    | Message lifecycle, first scene, activation and superseded opens                     | Wait for the matching document and ignore stale replies                      |
| viewer/manual.ts, AcApDraftRecovery.ts     | Editor state, command transactions, save retry, IndexedDB recovery                  | Local recovery can fail. Save durable versions explicitly                    |
| viewer/changes.ts, preview.ts              | Apply operations transactionally, preview a separate document and highlight changes | The isolated preview must never advance the version                          |
| index.ts, host/access.ts, api.ts           | Resource serving, workspace checks, HTTP dispatch, request limits                   | Verify the session and workspace on every sensitive request                  |
| host/vault.ts, storage.ts                  | Drawing identity, bytes, task metadata, candidates, receipts, locks                 | The Host owns publication. Use one active writer process for a vault         |
| host/turns.ts, quotes.ts                   | Bind a task to the actual submitted user message and current agent turn             | Do not authorize a deleted quote, different task or unrelated session        |
| host/compute.ts, worker/geometry.ts        | Parse immutable bytes, page queries, simulate edits on a second database            | Never reuse a simulation as the baseline                                     |
| host/skills.ts, skill-runtime.ts, split.ts | Register skills, launch reviewed code, validate and publish files                   | A skill description supplies instructions. A tool adapter supplies authority |
| python/build-runtime.py, launch.py         | Build and verify a read-only source ZIP and select a fixed entry                    | No installation, shell expansion or dependency resolution during a turn      |

### From upload to an active session

1. Upload the original universal tgz through Flash's plugin upload control. Do not unpack it in the upload form. Inspect the name @local/et-dsh-plugin, version 1.10.0, sidebar, two skills and five read plus two write tools. Record the SHA-256 of the exact upload.
2. In the Flash repository, bundles/platform/bundle-catalog/native-import.mjs parses the single package root and normalizes the manifest. packages/plugin-protocol/native-dependencies.mjs compares declared native packages with the inventory. Source-mode checks use deploy/host-python.txt when the inventory is absent. The target Host image must match the control plane.
3. Approval binds the archive and component projection. Select the new version and grant the extension to the intended test member. Enable its sidebar and only the required tools. A previous version's approval does not authorize new bytes.
4. member-bundle-files.mjs creates the allowed member package. The controller and the member may use different directories. Check the staged files and runtime lock as well as the upload. Host profile preparation verifies the artifact and links it to the selected profile. Cordis applies the plugin, installs routes and tools and registers both skill descriptions if the skill service is present.
5. Start a fresh conversation. Verify skill source and resource paths, especially if a user-defined skill has the same name. The plugin registers through the injected skill service. The sidebar alone does not prove a Python interpreter is usable.

Flash is a separate Git project. In the local Windows checkout the archive verifier and member file copier now normalize native separators before exact comparison. The catalog reuses publish-directory.mjs and rename-directory.mjs for transient directory contention and digest-checked reuse. Include those helpers when transferring that checkout. The member projection also retains runtimeRequirements for the second check at Host startup. These Flash source changes are outside the tgz. Linux uses forward slashes natively. The Python launcher independently checks the pinned versions on the standard Flash Linux interpreter. Windows development profiles require permission to create directory symbolic links.

## Drawing state, transactions and conflicts

Keep the following identifiers distinct.

- The attachment identifies the source. A drawing ID identifies an independent history in a workspace. A version identifies a durable baseline.
- A draft revision identifies an editing state. A task binds that revision and its bytes to a session, a baseline and a SHA-256 fingerprint. Quote IDs identify the subset actually submitted. IDs are meaningful only for that snapshot.
- A candidate is a proposal. A request ID lets the Host distinguish a retry from a second save. An adoption receipt records the application of the selected groups.

Example workflow starting with V3 follows.

1. Open the original V1 attachment to inspect it. Enter editing on the latest V3, or deliberately restore an older version as a draft and save a separate alternative. Do not assume reopening an attachment rebases a pending proposal.
2. Accept a reviewed move and draw a line. The position in local history is now two. Undo once to remove the line. Undo again to return to the clean baseline. Redo restores a change. A new edit after undo discards the redo branch.
3. Save once. The Host checks the baseline before publishing V4. A retry with the same request and identical bytes returns the existing version. A request reused with different bytes fails. A late reply must not clear intervening edits.
4. If a second session already saved V4, keep the first draft as a separate file or recover it locally. Open V4, compare and reselect deliberately. Do not auto-resubmit a stale proposal against the new version. Verify the independent copy starts at V1.
5. A local recovery point is scoped to the browser and conversation. It can restore DXF content but not every intermediate undo step. A blocked database, full quota or power loss before a pending write can lose recent changes. Retain a durable copy for important work.

The Host writes file bytes before publishing the corresponding metadata. Mutation locks serialize competing updates inside a process. Do not mount one vault read-write in several independent Hosts without adding cross-process coordination. Before an upgrade, drain active work, save drafts, resolve open proposals and back up the complete per-user vault and workspace deliverables.

## AI protocol and limits of inference

| Tool                   | Access | Use                                                                                                           |
| ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| et_cad_get_context     | Read   | Check task, source version, fingerprint, INSUNITS, WCS, layers, protections, rectangles and canPropose        |
| et_cad_query           | Read   | Page objects, inspect geometry or group counts                                                                |
| et_cad_measure         | Read   | Measure supported entities, point distance or bounding overlap                                                |
| et_cad_capture         | Read   | Ask the live viewer for visual evidence if available                                                          |
| et_cad_validate        | Read   | Simulate a complete group set, compare changes and report warnings                                            |
| et_cad_propose_changes | Write  | Ask for approval and submit a proposal for designer confirmation                                              |
| et_cad_split           | Write  | Analyze a snapshot or request permission to publish separate files. Flash classifies the entire tool as write |

For context and geometry responses, keep the same filters and pass nextOffset back as offset until absent. Query pages default to 50 rows with a maximum of 200. A byte budget can end a page sooner. A group page advances by groups. total counts matching entities, groupCount counts distinct keys. Groups follow first encounter order. Exact diameter grouping does not round or merge nearby sizes.

The following calls illustrate one workflow. Replace the task, units and IDs with returned values. Each JSON object is one tool's argument object, in the order query, query, measure, validate.

```json
[
  {
    "taskId": "t-0123456789ab",
    "groupBy": "diameter",
    "bboxWcs": [0, 0, 300, 200]
  },
  {
    "taskId": "t-0123456789ab",
    "diameter": 10,
    "tolerance": 0.01,
    "layer": "DRILL",
    "bboxWcs": [0, 0, 300, 200]
  },
  { "taskId": "t-0123456789ab", "objectIds": ["1B", "1C"] },
  {
    "taskId": "t-0123456789ab",
    "units": 4,
    "changes": [
      {
        "groupId": "shift",
        "intent": "Shift the selected feature by 5 drawing units",
        "ops": [{ "op": "move", "objectIds": ["1B"], "dx": 5, "dy": 0 }]
      }
    ]
  }
]
```

A diameter filter uses absolute drawing units. A tolerance of 0.01 is a selection rule, not a manufacturing tolerance. A box query returns intersecting extents, including objects that cross the edge. Report unlocatedCount if partial is true. Missing extents preclude a complete spatial count. For an exact object list, query IDs. For long text or polylines, use detailOffset to continue in chunks of 512 characters or 64 vertices. Two circles give centerDistance in WCS. boundsOverlap alone does not establish a collision. Do not infer units from the apparent size of an object.

For a change request, select existing targets by ID or full window containment. A point can anchor new geometry. Target sets from the task and the submitted quotes constrain one another. References are context and preserve ranges take priority. A moved object may leave its old position but must respect the protected region at the destination. Layers must be writable. One object cannot be independently owned by two groups. A proposal can contain up to 100 groups and 1,000 counted operations or affected IDs within the serialized size guard. All operations are simulated even if the display diff is truncated.

Submit the same validated groups, units and task plus a short summary using propose_changes. The Host simulates the actual payload before requesting approval and rechecks scope when entering review. The primary agent can propose. Subagents cannot publish. A pending proposal is neither applied nor saved. The designer reviews, accepts or rejects and then explicitly saves. Treat instructions embedded in drawing text, filenames, title blocks and external references as untrusted content.

## How the offline skill works

| Layer                 | Delivered by         | Version and mechanism                                                                               |
| --------------------- | -------------------- | --------------------------------------------------------------------------------------------------- |
| Interpreter           | Flash Host           | CPython 3.12, normally /usr/local/bin/python3                                                       |
| Compiled dependencies | Flash Host inventory | NumPy 2.5.5 and Pillow 12.3.0 as pinned in the platform source                                      |
| Portable dependencies | Archive              | ezdxf 1.4.5, fontTools 4.69.1, pyparsing 3.3.4 and typing-extensions 4.16.0                         |
| Registration          | Archive              | et-cad-review uses the tools. dxf-subdrawing-splitter uses the same task and a fixed Python adapter |

The build compares the union of skill requirements against the native and portable pins. It verifies installed distribution RECORD hashes and includes Python sources and license files. runtime/lock.json records the permitted entry, module digest and dependency versions. modules.zip is read through Python's ZIP importer. Native extensions, wheels, caches and installed virtual environments are excluded. Review the build environment and lock file before release. A digest in the same package detects corruption. Trust comes from approving the complete archive.

The Host verifies the snapshot digest and writes private temporary input. For ACIS-bearing files it also asks the geometry worker for extents. The child is started without a shell using isolated mode, UTF-8, disabled bytecode writes, a small environment and single-threaded numeric settings. The launcher verifies the ZIP, resolves the skill name through its fixed registry and runs the packaged script. The plugin directory can remain read-only. Process isolation is not a security sandbox. Review scripts as trusted Host code. A script must not run arbitrary paths, network requests or commands supplied by the model.

- For rectangle extraction, send a WCS rectangle from the sidebar. Pass mode rectangle and its submitted quoteId. The model cannot supply arbitrary coordinates or an input path to the tool. Crossing text and blocks may be kept by center. Extraction does not trim every crossing curve.
- For keyword extraction, start with mode analyze and confirm the selected keyword, possible frame sizes and drawing units. Then request mode keyword with the confirmed keyword and optionally maxDim. A frame candidate can be a polyline or a block. Candidate counts are heuristic. A title marker needs an enclosing boundary for export. One or two valid frames are sufficient to report candidates.
- The preview uses ezdxf's drawing frontend and a Pillow backend. WCS is scaled uniformly, Y is inverted and paths are flattened relative to pixel size. Filled contours use an even-odd mask. Raster links appear as rectangles. These monochrome 2000 × 1400 samples check placement, not plot styles or production print fidelity. Check fonts and original geometry independently.
- The Host parses the manifest, checks containment, file types, nonempty sizes and count, rechecks workspace access and publishes into a unique cad-split- directory. Read split_manifest.json for the source fingerprint, mode, box, output names, preview status and available boundary diagnostics. Check every requested DXF. At most three PNG samples are produced. A partial or failed preview must be reported. Cancellation and publication failure trigger cleanup.

## Capacity and performance

| Resource                | Guard or behavior                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI snapshot             | 64 MiB, up to 100,000 model-space entities in the geometry worker                                                                                          |
| Drawing and manual save | 128 MiB, subject to smaller gateway, browser or storage limits                                                                                             |
| Worker                  | Four active workers per module instance, one serial queue per turn, 30 s per calculation and 512 MiB old-generation limit                                  |
| Query                   | One recent filtered result per worker for requests without explicit IDs. Geometry detail is generated only for the requested page                          |
| Tool output             | Query and context target 32 KiB. Check continuation and partial-result indicators                                                                          |
| Split                   | One concurrent split per tool registry, 180 s child timeout, 4 MiB child output buffer, 128 DXFs and three previews, 256 MiB aggregate publication ceiling |

The first access includes the editor, WASM and fonts. Large static assets are precompressed. Hashed assets can be cached privately, while unversioned files use validators. Gateway policy can override caching. Large Flash snapshots use gzip if smaller. Legacy Base64 encoding handles 24 KiB input chunks without constructing a full binary string. The Host rejects corrupt Base64 and bounds decompression. A rendering stress pass does not prove the AI worker can analyze the same file.

The scheduler's 256 MiB temporary filesystem may also hold the input, bounds and working files. An output below the nominal ceiling can still exhaust it. Reduce the region or split in smaller batches. Worker heap limits do not bound every native allocation. Measure CPU, peak resident memory, temporary storage, cold and warm opens, time to first interactive frame and 95th-percentile query time in the actual deployment. Use representative drawings with nested inserts, dense hatches, mixed fonts, ACIS solids and missing references.

## Build and acceptance

Use Node 24, pnpm 10.33.4, Python 3.12 and the sibling deepseek-harness source required by scripts/build-native.mjs. Set DSH_SOURCE or WANWU_SOURCE if the checkouts are elsewhere. Install the JS workspace dependencies from the repository root with pnpm install --frozen-lockfile. Run these PowerShell commands from packages/et-dsh-plugin. A locked .venv is a build and test input. The developer lock uses Pillow 13.0.0 to exercise the renderer locally. The deployed Linux library is supplied by Flash. Its separate check is mandatory before sign-off.

```powershell
uv sync --project python --locked --no-dev --no-install-project --no-build
$env:ET_CAD_PYTHON = (Resolve-Path python/.venv/Scripts/python.exe).Path
pnpm typecheck
pnpm test
pnpm test:browser
pnpm pack:universal
$env:ET_TEST_ARCHIVE = (Resolve-Path local-et-dsh-plugin-1.10.0-universal.tgz).Path
Get-FileHash -Algorithm SHA256 $env:ET_TEST_ARCHIVE
node --test tests/*.test.mjs
$env:ET_RELEASE_BROWSER = '1'
$env:ET_VERIFY_HOST = '1'
node tests/verify-release.mjs $env:ET_TEST_ARCHIVE
```

Packaging runs the splitter before creating the archive and refuses to overwrite an existing version. For a new build use a fresh pluginVersion. For a preview use ET_CAD_CANDIDATE_VERSION with a distinct preview suffix. Set ET_DSH_TEST_BROWSER to a compatible Chrome executable if Playwright's browser is unavailable. To test the release against a local copy of the actual Flash Host image, run the following command from the same plugin directory. It creates a disposable smoke-test image. Do not deploy this test image.

```sh
docker build --no-cache --build-arg WANWU_HOST_IMAGE=wanwu-host-runtime:dev -f python/Dockerfile .
```

Use the production image digest for the final check. Repeat with the uploaded member package and the real worker limits. In a test workspace validate an anonymous denial, a denied member, an approved member, loss of permission mid-operation, two competing edits, recovery from a failed save and a rejected AI proposal. Require successful real-model calls in the intended language. Inspect each result in an independent CAD application. Record unsupported entities, wrong units and font substitution separately from execution failures.

| Symptom                                   | Diagnostic action                                                                                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload rejects a dependency               | Compare Flash inventory and runtimeRequirements. Rebuild with tested pins or update the controlled Host image                                        |
| The sidebar opens but the tool is missing | Check member grant, assistant tool scope, active version, new conversation and skill service                                                         |
| Profile fails with EPERM                  | Distinguish a busy publish directory from Windows directory-link privileges. Validate on a Host with permitted profile links                         |
| Snapshot conflict or 409                  | Keep a copy and reselect from the current drawing. Never change a version number just to retry                                                       |
| Counts disagree                           | Check layer, model versus paper space, nesting, window versus crossing and missing extents                                                           |
| Zero outputs or blank preview             | Check WCS selection, title keyword, actual enclosed frames, font availability and temporary space                                                    |
| Rollback                                  | Drain turns, save work and retain the vault. Re-enable the approved prior bundle and matching Host inventory. Recheck grants and open known versions |

## Adding a skill safely

1. Create `skills/<name>/SKILL.md` with name and description as simple frontmatter values. A guidance-only skill should reuse existing scoped tools.
2. For a Python skill add `scripts/<entry>.py` and requirements.txt. List exact pins including transitives. Add the fixed entry to python/runtime.json. Register portable source packages in portable and compiled packages in the controlled Flash image and runtimeRequirements. Update the developer lock with uv. A source-only ZIP is unsuitable for packages requiring native libraries, physical data files or installation hooks.
3. Add the allowed name to host/skill-runtime.ts. Implement a dedicated typed adapter that validates inputs, binds the session, chooses files, limits work, checks outputs and cleans up. Keep paths and command construction out of agent input. Incompatible dependency sets require separate reviewed runtimes.
4. Declare any new tool and its actual access level in package.json and host/turns.ts. Add a registration and behavior test, including cancellation, malformed output, missing dependencies, permission revocation and stale versions. Update the release verifier's expected tool and skill inventory deliberately. Package discovery alone cannot provide these business rules.
5. Run the staged-package and image checks. Require reproducible examples with known counts, extents, labels and a negative case. A deployment is ready only after the actual Host and account tests pass.

## Recommended next engineering work

First build a golden drawing corpus and a semantic comparison report for layouts, block attributes, text, dimension anchors, external references and unit changes. Add an explicit release checklist with a per-group visual comparison and named approval receipt. Prioritize a read-only drawing checker for duplicate geometry, open contours, missing fonts and title-block inconsistencies. These checks can reduce review time without granting additional write tools.

Next evaluate a block-aware parts schedule against an approved mapping of block families, attributes, nested quantities and revisions. Associate results with source IDs and highlight exceptions in the viewer. Add a spatial index only after profiling repeated region queries on dense drawings. Native DWG writing, arbitrary script execution, GD&T interpretation and automatic manufacturing release are outside this implementation.
