const catalyst = require('zcatalyst-sdk-node')

const { AppError } = require('./error')
const { AnalyticsClient, DATA_STORE_ONLY_COLUMNS } = require('./analytics')

const ROW_DELETED_EVENT = 'row_deleted'
const ROWID_PATTERN = /^[0-9]+$/

/**
 * @typedef {ReturnType<typeof catalyst.initialize>} CatalystApp
 * @typedef {import('./types/signals').DataStoreEvent} DataStoreEvent
 * @typedef {import('./types/signals').DataStoreRow} DataStoreRow
 */

/**
 * @param {DataStoreEvent} event
 * @returns {boolean}
 */
const isRowChange = (event) => Boolean(event.data?.table_details?.table_name)

/**
 * Converts the events into a Map of table name to changes, keeping only each row's latest change,
 * so a row updated and then deleted in one delivery ends deleted.
 * @param {DataStoreEvent[]} changes
 * @returns {Map<string, DataStoreEvent[]>} the latest change of each row, by table name
 */
const toTableChangesMap = (changes) => {
  /** @type {Map<string, Map<string, DataStoreEvent>>} */
  const tables = new Map()

  for (const change of changes) {
    const tableName = change.data.table_details.table_name
    const rowId = String(change.data.ROWID)

    if (!ROWID_PATTERN.test(rowId)) {
      throw new AppError(`Invalid ROWID in table '${tableName}' ::: ${rowId}`)
    }

    const rows = tables.get(tableName) ?? new Map()
    rows.set(rowId, change)
    tables.set(tableName, rows)
  }

  return new Map([...tables].map(([tableName, rows]) => [tableName, [...rows.values()]]))
}

/**
 * The columns /import leaves out of the Analytics table are left out here too.
 * @param {DataStoreRow} row
 * @returns {Record<string, unknown>}
 */
const withoutDataStoreOnlyColumns = ({ table_details: _tableDetails, ...row }) =>
  Object.fromEntries(Object.entries(row).filter(([column]) => !DATA_STORE_ONLY_COLUMNS.includes(column)))

/**
 * @param {{ analyticsClient: AnalyticsClient, viewId: string, changes: DataStoreEvent[] }} viewChanges
 * @returns {Promise<void>}
 */
const applyChangesToView = async ({ analyticsClient, viewId, changes }) => {
  const deletedChanges = changes.filter((change) => change.event_config.api_name === ROW_DELETED_EVENT)
  const addedOrUpdatedChanges = changes.filter((change) => change.event_config.api_name !== ROW_DELETED_EVENT)

  if (addedOrUpdatedChanges.length) {
    await analyticsClient.addOrUpdateRows({ viewId, rows: addedOrUpdatedChanges.map((change) => withoutDataStoreOnlyColumns(change.data)) })
  }

  if (deletedChanges.length) {
    const rowIds = deletedChanges.map((change) => String(change.data.ROWID))
    const deletedRows = await analyticsClient.deleteRowsById({ viewId, rowIds })
    console.log(`Deleted ${deletedRows} of ${rowIds.length} rows in Analytics; the rest were not there.`)
  }
}

/**
 * If another delivery creates the same table first, this one fails and Signals retries it, and the retry finds the table.
 * @param {{ catalystApp: CatalystApp, analyticsClient: AnalyticsClient, tableName: string }} table
 * @returns {Promise<string>} the new table's view id
 */
const createAnalyticsTable = async ({ catalystApp, analyticsClient, tableName }) => {
  const dataStoreColumns = await catalystApp.datastore().table(tableName).getAllColumns()
  const viewId = await analyticsClient.createTableFor({ tableName, dataStoreColumns })

  console.log(`Created the Analytics table '${tableName}'.`)
  return viewId
}

/**
 * Applies each table's changes to the Analytics table of the same name, creating it first when there is none.
 * @param {{ catalystApp: CatalystApp, changes: DataStoreEvent[] }} delivery
 * @returns {Promise<void>}
 */
const applyChangesToAnalytics = async ({ catalystApp, changes }) => {
  const analyticsClient = new AnalyticsClient(catalystApp)
  const viewIds = await analyticsClient.getViewIdsByTableName()

  for (const [tableName, tableChanges] of toTableChangesMap(changes)) {
    const viewId = viewIds.get(tableName) ?? await createAnalyticsTable({ catalystApp, analyticsClient, tableName })
    await applyChangesToView({ analyticsClient, viewId, changes: tableChanges })
  }
}

/**
 * @param {import('./types/event').EventDetails} event
 * @param {import('./types/event').Context} context
 * @returns {Promise<void>}
 */
module.exports = async (event, context) => {
  try {
    const { events } = /** @type {import('./types/signals').SignalsDelivery} */ (event.getRawData())
    const rowChanges = events.filter(isRowChange)

    if (rowChanges.length < events.length) {
      console.log('Skipped events that are not Data Store row events ::: ', events.length - rowChanges.length)
    }

    if (rowChanges.length) {
      await applyChangesToAnalytics({ catalystApp: catalyst.initialize(context), changes: rowChanges })
    }

    console.log('Rows have been synced to Zoho Analytics. Total changes synced ::: ', rowChanges.length)
    context.closeWithSuccess()
  } catch (err) {
    console.log('Error :::', err?.message || err)
    context.closeWithFailure()
  }
}
