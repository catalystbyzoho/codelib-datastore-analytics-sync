const crypto = require('crypto')

const { HttpError } = require('./error')
const { AnalyticsClient, DATA_STORE_ONLY_COLUMNS } = require('./analytics')

const IMPORT_LOCK_EXPIRY_HOURS = 6
const IMPORT_LOCK_SEGMENT_NAME = 'ZohoAnalyticsDatastoreSync'
const IMPORT_LOCK_KEY_PREFIX = 'Analytics_'
const IMPORT_JOB_NAME = 'analytics_import'
const IMPORT_JOB_POOL_NAME = 'AnalyticsTableImport'
const IMPORT_HANDLER_FUNCTION_NAME = 'zoho_analytics_datastore_sync_import_handler'

/**
 * @typedef {ReturnType<typeof import('zcatalyst-sdk-node').initialize>} CatalystApp
 * @typedef {Awaited<ReturnType<CatalystApp['cache']>['getSegmentDetails']>} Segment
 */

/**
 * @param {string} tableName
 * @returns {string}
 */
const importLockKeyFor = (tableName) => `${IMPORT_LOCK_KEY_PREFIX}${tableName}`

/**
 * Marks the table as importing, with a new token as the lock's value. Each import job renews the lock,
 * and the lock expires if the jobs stop without unlocking, so a stuck import does not block the table for good.
 * @param {{ segment: Segment, tableName: string }} tableImport
 * @returns {Promise<string>} the import's token
 */
const lockImport = async ({ segment, tableName }) => {
  const importToken = crypto.randomUUID()
  await segment.put(importLockKeyFor(tableName), importToken, IMPORT_LOCK_EXPIRY_HOURS)
  return importToken
}

/**
 * Only the import holding the lock may remove it.
 * @param {{ segment: Segment, tableName: string, importToken: string }} tableImport
 * @returns {Promise<void>}
 */
const unlockImport = async ({ segment, tableName, importToken }) => {
  if (await segment.getValue(importLockKeyFor(tableName)) === importToken) {
    await segment.delete(importLockKeyFor(tableName))
  }
}

/**
 * @param {{ catalystApp: CatalystApp, tableName: string }} table
 * @returns {Promise<void>}
 */
const assertTableHasRows = async ({ catalystApp, tableName }) => {
  const rows = await catalystApp.zcql().executeZCQLQuery(`SELECT ROWID FROM ${tableName} LIMIT 1`)

  if (!rows.length) {
    throw new HttpError(400, 'The table has no rows to import.')
  }
}

/**
 * Creates the Analytics table if needed and submits the first import job, which hands the rest to the next jobs.
 * @param {{ catalystApp: CatalystApp, tableName: string, importToken: string }} tableImport
 * @returns {Promise<void>}
 */
const createViewAndSubmitFirstJob = async ({ catalystApp, tableName, importToken }) => {
  const dataStoreColumns = await catalystApp.datastore().table(tableName).getAllColumns()

  if (dataStoreColumns.filter((column) => !DATA_STORE_ONLY_COLUMNS.includes(column.column_name)).length <= 1) {
    throw new HttpError(400, 'Table should atleast contain one column.')
  }

  await assertTableHasRows({ catalystApp, tableName })
  const analyticsClient = new AnalyticsClient(catalystApp)
  const viewId = (await analyticsClient.getViewIdsByTableName()).get(tableName) ??
    await analyticsClient.createTableFor({ tableName, dataStoreColumns })

  await catalystApp.jobScheduling().job().submitJob({
    job_name: IMPORT_JOB_NAME,
    target_type: 'Function',
    target_name: IMPORT_HANDLER_FUNCTION_NAME,
    jobpool_name: IMPORT_JOB_POOL_NAME,
    params: { tableName, viewId: String(viewId), importToken, lastRowId: '0' }
  })
}

/**
 * Starts importing a Data Store table into the Analytics table of the same name.
 * The import itself runs in zoho_analytics_datastore_sync_import_handler jobs.
 * @param {{ catalystApp: CatalystApp, tableName: string }} tableImport
 * @returns {Promise<void>}
 */
const startTableImport = async ({ catalystApp, tableName }) => {
  const segment = await catalystApp.cache().getSegmentDetails(IMPORT_LOCK_SEGMENT_NAME)

  if (await segment.getValue(importLockKeyFor(tableName))) {
    throw new HttpError(400, 'The given table is already in the progress of moving data to Analytics.')
  }

  const importToken = await lockImport({ segment, tableName })

  try {
    await createViewAndSubmitFirstJob({ catalystApp, tableName, importToken })
  } catch (err) {
    await unlockImport({ segment, tableName, importToken })
    throw err
  }
}

module.exports = { startTableImport }
