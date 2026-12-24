# Data Store Analytics Sync

**See your Catalyst app's data in Zoho Analytics reports - always up to date, with no manual exports.**

## What it does

```mermaid
flowchart LR
    app(["Your app"]) -- "saves data" --> store[("Catalyst<br/>Data Store")]
    store -- "1. Copies everything once" --> analytics[("Zoho<br/>Analytics")]
    store -- "2. Sends every change after that" --> analytics
    analytics --> reports(["Your reports<br/>and dashboards"])
```

1. **Copy everything once.** With one request, every row of a Data Store table is copied into a Zoho Analytics table of the same name. Large tables are fine: the copy runs in the background, a few thousand rows at a time.
2. **Keep it current.** From then on, every row your app adds, changes or deletes is sent to Zoho Analytics within moments, so your reports always show today's numbers.

## Why use it

- **No exports, no spreadsheets** - your reports read live data, not last week's download.
- **Any size of table** - from a few rows to millions.
- **Safe to repeat** - copying a table again updates what is already there instead of creating duplicates.
- **Works in every region** - US, EU, India, Australia, Japan, China, Canada and Saudi Arabia.

## Before you start

You need:

- A **Catalyst project** with your app's data in the Data Store.
- A **Zoho Analytics** account, with the workspace where the tables should go.
- This **CodeLib installed** in your project. You can find the installation guide in your Catalyst console: open the **Catalyst CodeLib** section at the bottom of the console and click the **Data Store Analytics Sync CodeLib** tile.

## Set it up

### Step 1 - Let the CodeLib use your Zoho Analytics account

Create a [Catalyst connection](https://docs.catalyst.zoho.com/en/cloud-scale/help/connections/introduction/) to your Zoho Analytics account. Catalyst signs in to Zoho Analytics for the CodeLib and keeps the sign-in fresh, so no passwords or tokens go into the settings.

1. In the Catalyst console, open **Connections** and create a connection for **Zoho Analytics**, one of the default services, so no client registration is needed.
2. Select the scopes below and sign in with your Zoho Analytics account.
3. Note the connection's **link name**; it goes into the settings in step 2.

```
ZohoAnalytics.metadata.read,ZohoAnalytics.modeling.create,ZohoAnalytics.data.create,ZohoAnalytics.data.update,ZohoAnalytics.data.delete
```

| Scope | Lets the CodeLib |
| --- | --- |
| `ZohoAnalytics.metadata.read` | Find the Analytics table with the same name as a Data Store table |
| `ZohoAnalytics.modeling.create` | Create that Analytics table on the first copy or update |
| `ZohoAnalytics.data.create` | Copy rows in and add new rows |
| `ZohoAnalytics.data.update` | Update changed rows |
| `ZohoAnalytics.data.delete` | Delete removed rows |

### Step 2 - Fill in the settings

In your project folder, fill in these [environment variables](https://docs.catalyst.zoho.com/en/serverless/help/functions/implementation/#environmental-variables) under `env_variables` in `functions/<function>/catalyst-config.json` of all three functions, then deploy the functions again with `catalyst deploy --only functions`. If one is missing, the function stops and names it in the logs.

| Setting | What to enter |
| --- | --- |
| `ANALYTICS_CONNECTION_NAME` | The link name of the connection from step 1 |
| `ORG_ID` | Your Zoho Analytics organization ID |
| `WORKSPACE_ID` | The Zoho Analytics workspace the tables go to |
| `ZOHO_REGION` | Your region: `us`, `eu`, `in`, `au`, `jp`, `cn`, `ca` or `sa` |
| `CODELIB_SECRET_KEY` | A password of your choice, needed to call the CodeLib (only in `zoho_analytics_datastore_sync_routes_handler`) |

### Step 3 - Turn on automatic updates

In the Catalyst console, open **Signals** (click **Start Exploring** the first time) and:

1. Add a Catalyst publisher for the **Data Store**, with **Event Ordering** enabled.
2. Create a rule with the **row_inserted**, **row_updated** and **row_deleted** events of the tables you want in Zoho Analytics.
3. Choose the **zoho_analytics_datastore_sync_record_handler** function as the target.

### Step 4 - Copy your tables

Copy each table that already has rows once, as shown below. Automatic updates keep it current from then on.

A new, empty table needs no copy: once it is in the Signals rule, its first change creates its Zoho Analytics table.

## Use it

All requests go to `https://<your-project-domain>/server/zoho_analytics_datastore_sync_routes_handler` and need your `CODELIB_SECRET_KEY` in the `catalyst-codelib-secret-key` header.

### Copy a whole table

```bash
curl -X POST "https://<your-project-domain>/server/zoho_analytics_datastore_sync_routes_handler/import" \
  -H "catalyst-codelib-secret-key: <your secret key>" \
  -H "Content-Type: application/json" \
  -d '{ "tableName": "Orders" }'
```

| Field | What to send |
| --- | --- |
| `tableName` | The Data Store table name: letters, digits and underscores, up to 100 characters |

Returns `200` once the copy has started. The copy runs in the background. Follow it in the Catalyst [application logs](https://docs.catalyst.zoho.com/en/devops/help/logs/application-logs/).

### Fix a single row

If one row in Zoho Analytics is missing or out of date, send it again:

```bash
curl -X POST "https://<your-project-domain>/server/zoho_analytics_datastore_sync_routes_handler/row" \
  -H "catalyst-codelib-secret-key: <your secret key>" \
  -H "Content-Type: application/json" \
  -d '{ "tableName": "Orders", "rowId": "3215000000123456", "action": "update" }'
```

| Field | What to send |
| --- | --- |
| `tableName` | The Data Store table name |
| `rowId` | The row's ROWID in quotes, for example `"3215000000123456"`. Sent without quotes, large IDs can change and point to the wrong row |
| `action` | `insert` or `update` copies the row from the Data Store; `delete` removes it from Zoho Analytics |

Returns `200` when the row is done.

### What you get back

| Status | When |
| --- | --- |
| `200` | Done (`/row`) or started (`/import`) |
| `400` | A field is missing or invalid, the table has no rows, the row is not in the Data Store, or the table is already being copied |
| `401` | The secret key header is missing or wrong |
| `403` | Zoho Analytics denies access, for example when the connection lacks a scope |
| `404` | The Data Store table, its Zoho Analytics table, or the row in Zoho Analytics was not found |
| `409` | Zoho Analytics reports a conflict, such as a table that already exists |
| `500` | Anything else; the details are in the application logs |

## Note

- **Table names match.** Each Data Store table goes to the Zoho Analytics table with exactly the same name. The copy or the table's first automatic update creates it if it does not exist.
- **One copy of a table at a time.** A second copy of the same table is refused until the first one finishes.
- **Copying several tables at once:** the CodeLib's job pool **AnalyticsTableImport** has 256 MB, so it copies one table at a time and queues the rest. Give it more memory in **Job Scheduling** to copy several tables at once.
- **Avoid editing a table while it is being copied.** A row changed during the copy can end up with its old value in Zoho Analytics. If that happens, send the row again with **Fix a single row**.
- **Rows deleted while automatic updates were off** stay in Zoho Analytics, even after a new copy. Remove them with **Fix a single row** and `delete`.
- **To stop a copy**, delete the key `Analytics_<tableName>` from the `ZohoAnalyticsDatastoreSync` cache segment. The copy stops at its next step.
- **Not copied:** the Data Store's own `CREATORID`, `CREATEDTIME` and `MODIFIEDTIME` columns.
- **Get an email when something fails:** create an [application alert](https://docs.catalyst.zoho.com/en/devops/help/application-alerts/introduction/) on the CodeLib's error logs and add recipients under **Notify Emails**.
- **Sensitive data:** the Catalyst resources of this CodeLib are not subject to HIPAA compliance. If you work with ePHI or other sensitive user data, use [Catalyst's HIPAA compliance](https://docs.catalyst.zoho.com/en/getting-started/hipaa-compliance/) support and enable the PII/ePHI validator for the necessary Data Store columns.

---

## Under the hood

### What the CodeLib installs

| Resource | Created by | Purpose |
| --- | --- | --- |
| [Advanced I/O function](https://docs.catalyst.zoho.com/en/serverless/help/functions/advanced-io/) `zoho_analytics_datastore_sync_routes_handler` | CodeLib install | `/import` and `/row` |
| [Job function](https://docs.catalyst.zoho.com/en/serverless/help/functions/job-functions/) `zoho_analytics_datastore_sync_import_handler` | CodeLib install | Copies a table into Zoho Analytics, a batch at a time |
| [Event function](https://docs.catalyst.zoho.com/en/serverless/help/functions/event-functions/) `zoho_analytics_datastore_sync_record_handler` | CodeLib install | Applies each Signals delivery of row changes to Zoho Analytics |
| [Cache](https://docs.catalyst.zoho.com/en/cloud-scale/help/cache/introduction/) segment `ZohoAnalyticsDatastoreSync` | CodeLib install | Marks the tables being copied, so a table is never copied twice at once |
| [Job Scheduling](https://docs.catalyst.zoho.com/en/job-scheduling/help/jobpool/introduction/) job pool `AnalyticsTableImport` | CodeLib install | Runs the copy's jobs, one at a time at 256 MB |
| [Signals](https://docs.catalyst.zoho.com/en/signals/) rule | You (step 3) | Sends Data Store row events to the event function |

### How a copy runs

1. `/import` locks the table in the cache segment with a token created for this copy, finds or creates the Zoho Analytics table, and submits the first job to the **AnalyticsTableImport** pool.
2. The job reads the table in ROWID order and sends batches of up to 3,000 rows (or about 10 MB) to Zoho Analytics. Rows are matched on ROWID, so existing rows are updated instead of duplicated.
3. After 10 minutes, the job submits the next job with the last ROWID it copied, well inside a job's 15 minute limit. The job that reaches the end of the table unlocks it.

Between batches the job pauses for half a second. If Zoho Analytics is busy (too many requests, a server error or a failed connection), the job waits 30, 60 and then 120 seconds and sends the batch again, which is safe as rows are matched on ROWID. If it is still busy after that, the copy stops, the table is unlocked and the error is in the logs; run the copy again later.

A job continues only while the table's lock holds its copy's token. Every batch renews the lock, and the lock expires 6 hours after the last batch, so a stuck copy does not block a table for long.

### How automatic updates run

Signals sends row changes in batches. For each batch, the event function keeps only each row's latest change, then makes one add-or-update call and one delete call per table. If a table in the batch has no Zoho Analytics table yet, the event function creates it with the table's columns first. If two batches create the same table at once, one of them fails and Signals retries it.
