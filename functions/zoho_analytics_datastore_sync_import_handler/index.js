const crypto = require('crypto')
const catalyst = require('zcatalyst-sdk-node')

const { AppError } = require('./error')
const { AnalyticsClient, AnalyticsError } = require('./analytics')

const IMPORT_LOCK_SEGMENT_NAME = 'ZohoAnalyticsDatastoreSync'
const IMPORT_LOCK_KEY_PREFIX = 'Analytics_'
const IMPORT_LOCK_EXPIRY_HOURS = 6
const IMPORT_JOB_NAME = 'analytics_import'
const IMPORT_JOB_POOL_NAME = 'AnalyticsTableImport'
const IMPORT_HANDLER_FUNCTION_NAME = 'zoho_analytics_datastore_sync_import_handler'
const ZCQL_MAX_ROWS = 300
const MAX_ROWS_PER_ANALYTICS_IMPORT = 3000
const MAX_BYTES_PER_ANALYTICS_IMPORT = 10 * 1024 * 1024
const JOB_RUN_TIME_MS = 10 * 60 * 1000
const PAUSE_BETWEEN_BATCHES_MS = 500
const RETRY_WAITS_MS = [30 * 1000, 60 * 1000, 120 * 1000]
const DATA_STORE_ONLY_COLUMNS = ['CREATORID', 'CREATEDTIME', 'MODIFIEDTIME']

const TABLE_NAME_PATTERN = /^[A-Za-z0-9_]{1,100}$/
const NUMERIC_ID_PATTERN = /^[0-9]{1,19}$/
const IMPORT_TOKEN_PATTERN = /^[0-9a-f-]{36}$/

/**
 * @typedef {ReturnType<typeof catalyst.initialize>} CatalystApp
 * @typedef {Awaited<ReturnType<CatalystApp['cache']>['getSegmentDetails']>} Segment
 */

/**
 * One job's share of a table import. lastRowId is the ROWID the previous job stopped at ('0' for the first job).
 * @typedef {{ tableName: string, viewId: string, importToken: string, lastRowId: string }} ImportJobParams
 */

/**
 * @param {Record<string, string>} params
 * @returns {ImportJobParams}
 */
const toImportJobParams = ({ tableName, viewId, importToken, lastRowId }) => {
  const valid = TABLE_NAME_PATTERN.test(tableName ?? '') &&
    NUMERIC_ID_PATTERN.test(viewId ?? '') &&
    IMPORT_TOKEN_PATTERN.test(importToken ?? '') &&
    NUMERIC_ID_PATTERN.test(lastRowId ?? '')

  if (!valid) {
    throw new AppError(`Invalid import job params ::: ${JSON.stringify({ tableName, viewId, lastRowId })}`)
  }

  return { tableName, viewId, importToken, lastRowId }
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Zoho Analytics does not document its throttling error, so too many requests (429), a server error (5xx)
 * and a failed connection are all treated as "busy, try again later".
 * @param {unknown} err
 * @returns {boolean}
 */
const isAnalyticsBusy = (err) =>
  (err instanceof AnalyticsError && (err.httpStatus === 429 || err.httpStatus >= 500)) ||
  (err instanceof TypeError && err.message === 'fetch failed')

/**
 * Sends the batch, waiting and sending it again while Zoho Analytics is busy, and fails once the retries run out.
 * Sending a batch again is safe, as rows are matched on ROWID.
 * @param {{ analyticsClient: AnalyticsClient, viewId: string, rows: Array<Record<string, unknown>>, deadline: number }} batch
 * @returns {Promise<boolean>} false when the job has no time left to wait; the next job then sends the batch again
 */
const addOrUpdateWithRetries = async ({ analyticsClient, viewId, rows, deadline }) => {
  for (const waitMs of [...RETRY_WAITS_MS, null]) {
    try {
      await analyticsClient.addOrUpdateRows({ viewId, rows })
      return true
    } catch (err) {
      if (!isAnalyticsBusy(err)) {
        throw err
      }

      if (waitMs === null) {
        throw new Error(`Zoho Analytics stayed busy after ${RETRY_WAITS_MS.length} retries ::: ${err.message}`)
      }

      if (Date.now() + waitMs > deadline) {
        return false
      }

      console.log(`Zoho Analytics is busy (${err.message}); sending the batch again in ${waitMs / 1000} s.`)
      await sleep(waitMs)
    }
  }
}

/**
 * @param {string} tableName
 * @returns {string}
 */
const importLockKeyFor = (tableName) => `${IMPORT_LOCK_KEY_PREFIX}${tableName}`

/**
 * The token is compared in constant time, as it is what ties a job to the table's import.
 * @param {{ segment: Segment, tableName: string, importToken: string }} tableImport
 * @returns {Promise<boolean>} whether the table's lock belongs to this import
 */
const holdsImportLock = async ({ segment, tableName, importToken }) => {
  const lockToken = Buffer.from(await segment.getValue(importLockKeyFor(tableName)) ?? '')
  const jobToken = Buffer.from(importToken)

  return lockToken.length === jobToken.length && crypto.timingSafeEqual(lockToken, jobToken)
}

/**
 * @param {{ segment: Segment, tableName: string, importToken: string }} tableImport
 * @returns {Promise<void>}
 */
const renewImportLock = async ({ segment, tableName, importToken }) => {
  await segment.update(importLockKeyFor(tableName), importToken, IMPORT_LOCK_EXPIRY_HOURS)
}

/**
 * Only the import holding the lock may remove it.
 * @param {{ segment: Segment, tableName: string, importToken: string }} tableImport
 * @returns {Promise<void>}
 */
const unlockImport = async ({ segment, tableName, importToken }) => {
  if (await holdsImportLock({ segment, tableName, importToken })) {
    await segment.delete(importLockKeyFor(tableName))
  }
}

/**
 * @param {Record<string, unknown>} row
 * @returns {Record<string, unknown>}
 */
const withoutDataStoreOnlyColumns = (row) =>
  Object.fromEntries(Object.entries(row).filter(([column]) => !DATA_STORE_ONLY_COLUMNS.includes(column)))

/**
 * Reads the rows after lastRowId in ROWID order, up to what one Analytics import may take.
 * Reading by ROWID instead of by offset means rows deleted meanwhile cannot shift other rows out of the import.
 * @param {{ catalystApp: CatalystApp, tableName: string, lastRowId: string }} position
 * @returns {Promise<{ rows: Array<Record<string, unknown>>, reachedEnd: boolean }>}
 */
const readNextRows = async ({ catalystApp, tableName, lastRowId }) => {
  const rows = []
  let afterRowId = lastRowId
  let bytes = 0

  while (rows.length < MAX_ROWS_PER_ANALYTICS_IMPORT && bytes < MAX_BYTES_PER_ANALYTICS_IMPORT) {
    const page = await catalystApp.zcql()
      .executeZCQLQuery(`SELECT * FROM ${tableName} WHERE ROWID > ${afterRowId} ORDER BY ROWID LIMIT ${ZCQL_MAX_ROWS}`)
    const pageRows = page.map((result) => withoutDataStoreOnlyColumns(result[tableName]))

    rows.push(...pageRows)
    bytes += Buffer.byteLength(JSON.stringify(pageRows))

    if (pageRows.length < ZCQL_MAX_ROWS) {
      return { rows, reachedEnd: true }
    }

    afterRowId = String(pageRows[pageRows.length - 1].ROWID)
  }

  return { rows, reachedEnd: false }
}

/**
 * Imports batches of rows until the table ends or the job has run for JOB_RUN_TIME_MS, well inside a job's 15 minute limit.
 * Every job tries at least one batch, so a chain of jobs always moves forward or fails.
 * @param {{ catalystApp: CatalystApp, segment: Segment, params: ImportJobParams, deadline: number }} jobRun
 * @returns {Promise<{ lastRowId: string, reachedEnd: boolean, importedRows: number }>}
 */
const importUntilDeadline = async ({ catalystApp, segment, params, deadline }) => {
  const analyticsClient = new AnalyticsClient(catalystApp)
  let lastRowId = params.lastRowId
  let importedRows = 0

  do {
    const { rows, reachedEnd } = await readNextRows({ catalystApp, tableName: params.tableName, lastRowId })

    if (rows.length && !(await addOrUpdateWithRetries({ analyticsClient, viewId: params.viewId, rows, deadline }))) {
      return { lastRowId, reachedEnd: false, importedRows }
    }

    lastRowId = rows.length ? String(rows[rows.length - 1].ROWID) : lastRowId
    importedRows += rows.length
    await renewImportLock({ segment, ...params })

    if (reachedEnd) {
      return { lastRowId, reachedEnd, importedRows }
    }

    await sleep(PAUSE_BETWEEN_BATCHES_MS)
  } while (Date.now() < deadline)

  return { lastRowId, reachedEnd: false, importedRows }
}

/**
 * @param {{ catalystApp: CatalystApp, params: ImportJobParams }} nextJob
 * @returns {Promise<void>}
 */
const submitNextImportJob = async ({ catalystApp, params }) => {
  await catalystApp.jobScheduling().job().submitJob({
    job_name: IMPORT_JOB_NAME,
    target_type: 'Function',
    target_name: IMPORT_HANDLER_FUNCTION_NAME,
    jobpool_name: IMPORT_JOB_POOL_NAME,
    params
  })
}

/**
 * Imports the next part of the table, then hands the rest to a new job, or unlocks the table at its end.
 * @param {{ catalystApp: CatalystApp, segment: Segment, params: ImportJobParams, deadline: number }} jobRun
 * @returns {Promise<void>}
 */
const continueImport = async ({ catalystApp, segment, params, deadline }) => {
  if (!(await holdsImportLock({ segment, ...params }))) {
    console.log(`The import of table '${params.tableName}' is no longer running, so this job stops.`)
    return
  }

  const { lastRowId, reachedEnd, importedRows } = await importUntilDeadline({ catalystApp, segment, params, deadline })

  if (reachedEnd) {
    await unlockImport({ segment, ...params })
    console.log(`Imported table '${params.tableName}' into Zoho Analytics. Rows in this last job ::: ${importedRows}`)
    return
  }

  await submitNextImportJob({ catalystApp, params: { ...params, lastRowId } })
  console.log(`Imported ${importedRows} rows of table '${params.tableName}' up to ROWID ${lastRowId}; the next job continues.`)
}

/**
 * @param {import('./types/job').JobRequest} jobRequest
 * @param {import('./types/job').Context} context
 * @returns {Promise<void>}
 */
module.exports = async (jobRequest, context) => {
  const deadline = Date.now() + JOB_RUN_TIME_MS
  let params
  let segment

  try {
    params = toImportJobParams(jobRequest.getAllJobParams())
    const catalystApp = catalyst.initialize(context, { scope: 'admin' })
    segment = await catalystApp.cache().getSegmentDetails(IMPORT_LOCK_SEGMENT_NAME)

    await continueImport({ catalystApp, segment, params, deadline })
    context.closeWithSuccess()
  } catch (err) {
    console.log('Error :::', params?.tableName ?? '', err?.message || err)

    if (segment && params) {
      await unlockImport({ segment, ...params }).catch((unlockErr) => console.log('Unlock failed :::', unlockErr?.message || unlockErr))
    }

    context.closeWithFailure()
  }
}
