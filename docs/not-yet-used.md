# Present, not yet used

Code that is in the repository and that no running part calls. It is kept on
purpose. Nothing here is a working feature.

`npm run lint` runs `scripts/check-unused.mjs`. It fails when an export, or a
method of an exported interface, that nothing calls is missing from this page,
and when a line here is no longer true. Use the thing, or add a line with the
name, the file and the reason. Take the line out when it is used or deleted.

Every table row on this page is read by the check, so keep other tables out.

A green check does not say that everything else is used. It does not see:

- code that only other uncalled code calls, such as a helper of a listed
  function;
- an export that only its own file uses, which counts as called;
- a name that is only passed around or named in a type, which counts as called;
- methods of an object or a class with no exported interface, methods of an
  interface that is not exported, and methods one level down inside an interface;
- unused types, fields, settings, table columns, and whole files with no export;
- a table that another table or an uncalled function refers to;
- an import written as `import()`, or a name built from a string: a use of that
  kind is missed, so the check asks for a line although the thing is used;
- a method called through a type of the caller's own that only looks like the
  interface: also missed in the same way;
- anything outside `apps/*/src` and `packages/*/src`. The scripts in
  `apps/*/scripts` count as callers but are not checked. `tests/`, `scripts/`
  and test files are neither.

## Leads

For leads, which are planned and not built. Database tests run these.

| Name                          | File                                   | Why it is kept                                              |
| ----------------------------- | -------------------------------------- | ----------------------------------------------------------- |
| `appendConversation`          | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `applyLeadPatch`              | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `closeLead`                   | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `createLeadUnlessPhoneExists` | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `findLeads`                   | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `getLatestAdReferral`         | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `recordAdReferral`            | `packages/db/src/leads.ts`             | The lead pages and intake of the CRM, planned and not built |
| `claimFirstReply`             | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `claimOutreach`               | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `findDueForRetry`             | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `getInboxRow`                 | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `hasRecentContact`            | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `insertReceived`              | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `listExhausted`               | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `listMetaLeads`               | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `recordFetched`               | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `recordIngestFailure`         | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `recordOutreach`              | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `recordSaved`                 | `packages/db/src/meta-leads.ts`        | Intake of leads from Meta forms, planned and not built      |
| `leadResponsibles`            | `packages/business-config/src/team.ts` | Who a lead can be given to                                  |

## Conversations and messages

For abilities that are not built yet.

| Name                                       | File                                                    | Why it is kept                                                     |
| ------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------ |
| `IChannelClient.sendCustomerNotice`        | `apps/assistant/src/services/channel/types.ts`          | A template message to a customer, for reminders that are not built |
| `IClientStore.upsert`                      | `apps/assistant/src/services/client-store/types.ts`     | Saves what is learned about a customer; no ability saves it yet    |
| `ClientDetailsRecorder.record`             | `apps/assistant/src/modules/customer-memory/types.ts`   | For a tool that learns a name or e-mail in a turn, such as booking |
| `ClientDetailsRecorder.get`                | `apps/assistant/src/modules/customer-memory/types.ts`   | Read by the turn once such a tool exists                           |
| `createClientDetailsRecorder`              | `apps/assistant/src/modules/customer-memory/types.ts`   | Makes the recorder above                                           |
| `ISessionStore.listActiveCustomerSessions` | `apps/assistant/src/services/session/types.ts`          | For a list of open conversations on the owner's side               |
| `ISessionStore.markBotPaused`              | `apps/assistant/src/services/session/types.ts`          | For the owner taking over a conversation                           |
| `ISessionStore.resumeSession`              | `apps/assistant/src/services/session/types.ts`          | For giving a conversation back to the assistant                    |
| `ISessionStore.setBookedMeeting`           | `apps/assistant/src/services/session/types.ts`          | For booking a meeting, which is not built                          |
| `LifecycleEmitter.on`                      | `apps/assistant/src/services/lifecycle-events/types.ts` | Events are sent; no part of the program listens yet                |
| `createSessionStore`                       | `apps/assistant/src/services/session/index.ts`          | Picks a session store by setting; the program builds its own       |
| `byGender`                                 | `apps/assistant/src/utils/operator.ts`                  | Wording about the operator by grammatical gender                   |
| `splitSentences`                           | `apps/assistant/src/utils/sentences.ts`                 | Splits a reply into sentences                                      |
| `isoWithOffset`                            | `apps/assistant/src/utils/tz.ts`                        | Time in the business's zone, for calendar work                     |
| `wallClockIn`                              | `apps/assistant/src/utils/tz.ts`                        | Time in the business's zone, for calendar work                     |
| `wallClockToInstant`                       | `apps/assistant/src/utils/tz.ts`                        | Time in the business's zone, for calendar work                     |

## Settings and instructions

No command or screen calls these yet.

| Name                               | File                                                   | Why it is kept                                                                |
| ---------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `listInstructions`                 | `packages/db/src/instruction-overrides.ts`             | For editing instructions from a screen                                        |
| `saveInstructionEdit`              | `packages/db/src/instruction-overrides.ts`             | For editing instructions from a screen                                        |
| `resetInstructionEdit`             | `packages/db/src/instruction-overrides.ts`             | For editing instructions from a screen                                        |
| `instructionEditHistory`           | `packages/db/src/instruction-overrides.ts`             | For editing instructions from a screen                                        |
| `setFeatureSwitches`               | `packages/db/src/settings.ts`                          | Turns the AI conversation on or off; only tests call it                       |
| `saveBusinessSettings`             | `apps/assistant/src/services/settings-store.ts`        | For editing settings from a screen                                            |
| `describeBusinessConfigSource`     | `packages/business-config/src/loader.ts`               | Says where the settings file came from                                        |
| `TeamDirectory.memberByEmail`      | `packages/business-config/src/team.ts`                 | For signing in by e-mail, which is not built                                  |
| `TeamDirectory.memberName`         | `packages/business-config/src/team.ts`                 | For naming a team member in a message                                         |
| `TeamDirectory.resolvePhoneByName` | `packages/business-config/src/team.ts`                 | For giving a task to a person by name                                         |
| `safetyRailsScenarios`             | `apps/assistant/src/modules/safety-rails/scenarios.ts` | Quality scenarios; the module does not hand them over and no command runs any |

## Tables

The migrations create them and nothing reads or writes them.

| Name            | File                        | Why it is kept                                   |
| --------------- | --------------------------- | ------------------------------------------------ |
| `eventDates`    | `packages/db/src/schema.ts` | Dates of events, for sign-ups that are not built |
| `shoppingItems` | `packages/db/src/schema.ts` | The shopping list, not built                     |

## For tests only

Only tests call these.

| Name                                  | File                                                     | Why it is kept                                                   |
| ------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| `createFakeAiClient`                  | `apps/assistant/src/services/ai/fake.ts`                 | A stand-in for the AI model                                      |
| `FakeAiClient.setNextResponse`        | `apps/assistant/src/services/ai/fake.ts`                 | Controls of the stand-in                                         |
| `FakeAiClient.setNextError`           | `apps/assistant/src/services/ai/fake.ts`                 | Controls of the stand-in                                         |
| `FakeAiClient.getCallHistory`         | `apps/assistant/src/services/ai/fake.ts`                 | Controls of the stand-in                                         |
| `FakeAiClient.clearCallHistory`       | `apps/assistant/src/services/ai/fake.ts`                 | Controls of the stand-in                                         |
| `createPostgresClientStoreFromUrl`    | `apps/assistant/src/services/client-store/postgres.ts`   | A store with its own connection                                  |
| `PostgresClientStoreWithClose.close`  | `apps/assistant/src/services/client-store/postgres.ts`   | Closes that connection                                           |
| `createPostgresSessionStoreFromUrl`   | `apps/assistant/src/services/session/postgres.ts`        | A store with its own connection                                  |
| `PostgresSessionStoreWithClose.close` | `apps/assistant/src/services/session/postgres.ts`        | Closes that connection                                           |
| `IInboundDeduper.size`                | `apps/assistant/src/middleware/inbound-dedupe.ts`        | Lets a test see how many ids are held                            |
| `parseConfig`                         | `apps/assistant/src/config.ts`                           | Reads the settings or throws; the program reads them another way |
| `resolveBusinessForRuntime`           | `apps/assistant/src/business-config/resolve.ts`          | Check of module names with shared settings filled in             |
| `serializeTranscript`                 | `apps/assistant/src/services/ai/serialize-transcript.ts` | Turns a conversation into text                                   |
